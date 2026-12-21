import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  entryLabels,
  interviewTimeline,
  interviewZipFileName,
  parseParticipantCode,
  recordingFileName,
  transcriptFileName,
  type SaveTranscriptInput,
  type TranscriptView,
  syncInterviewItemSchema,
  syncParticipantItemSchema,
  type FormDefinition,
  type InterviewView,
  type ParticipantDetail,
  type ParticipantSummary,
  type SyncInterviewItem,
  type SyncItemError,
  type SyncParticipant,
  type SyncParticipantItem,
  type SyncSubmissionResult,
  type VoidedItem,
} from '@fieldnotes/shared';
import { notVoided, Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ERASED } from '../sync/sync.service.js';
import type { ZipFile } from './zip.js';

/** Audio files one person may be sending at the same time (the app sends one at a time). */
const MAX_UPLOADS_AT_ONCE = 3;
/** A half-received file this old belongs to an upload that died (uploads have an hour at most). */
const ABANDONED_AFTER_MS = 2 * 60 * 60_000;

type StoredEntry = { key: string; questionId: string | null; parentKey: string | null; prompt: string | null; notes: string; startMs?: number | null };
type StoredRecording = { id: string; entryKey: string; mimeType: string; durationMs: number; startMs: number | null; uploadedAt: Date | null };

/**
 * An interview's audio in the order it is played, each file with where it
 * begins and its download name, and where each question begins (see
 * interviewTimeline in the shared package).
 */
function audioOf<R extends StoredRecording>(code: string, interview: { startedAt: Date; number: number; entries: StoredEntry[] }, recordings: R[]) {
  const { parts, starts } = interviewTimeline(interview.entries, recordings);
  const name = { code, startedAt: interview.startedAt.toISOString(), interviewNumber: interview.number };
  return {
    starts,
    parts: parts.map((r, index) => ({
      ...r,
      fileName: recordingFileName({ ...name, mimeType: r.mimeType, ...(parts.length > 1 ? { part: index + 1 } : {}) }),
    })),
  };
}

function toTranscriptView(t: { text: string; updatedAt: Date; updatedBy: { id: string; name: string } }): TranscriptView {
  return { text: t.text, updatedBy: { id: t.updatedBy.id, name: t.updatedBy.name }, updatedAt: t.updatedAt.toISOString() };
}

/** The same per-item answer as POST /sync/submissions. */
export interface SyncItemsResponse {
  results: SyncSubmissionResult[];
  summary: { created: number; duplicate: number; rejected: number };
}

const error = (code: SyncItemError['code'], message: string): SyncItemError => ({ questionId: null, code, message });

function summarize(results: SyncSubmissionResult[]): SyncItemsResponse {
  const count = (status: SyncSubmissionResult['status']) => results.filter((r) => r.status === status).length;
  return { results, summary: { created: count('created'), duplicate: count('duplicate'), rejected: count('rejected') } };
}

function rawId(raw: unknown): string | null {
  const id = (raw as { id?: unknown } | null)?.id;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null;
}

function invalid(index: number, raw: unknown, zodError: { issues: { path: PropertyKey[]; message: string }[] }): SyncSubmissionResult {
  return {
    index,
    id: rawId(raw),
    status: 'rejected',
    errors: zodError.issues.map((issue) =>
      error('invalid_item', issue.path.length ? `${issue.path.map(String).join('.')}: ${issue.message}` : issue.message),
    ),
  };
}

/** The same JSON, whatever the key order (Postgres jsonb reorders keys). */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** Who may see what, for one project member. */
const visibleParticipants = (m: Membership): Prisma.ParticipantWhereInput => ({
  projectId: m.projectId,
  // Field workers: only the participants they added. Research leads: all.
  ...(m.role === 'COLLECTOR' ? { createdById: m.userId } : {}),
});

@Injectable()
export class ParticipantsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ParticipantsService.name);
  private readonly recordingsDir: string;
  /** The audio files arriving now, by recording id. */
  private readonly uploads = new Map<string, { userId: string; stop: AbortController }>();
  private cleaning: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.recordingsDir = config.get('RECORDINGS_DIR', { infer: true });
  }

  // -------------------------------------------------------------------------
  // POST /sync/participants
  // -------------------------------------------------------------------------

  /**
   * Stores participants added on the phone. Each must be in a project the
   * user belongs to, with a code starting with the user's prefix there.
   * Safe to repeat: the same participant again is a "duplicate".
   */
  async syncParticipants(userId: string, items: unknown[]): Promise<SyncItemsResponse> {
    const memberships = new Map(
      (await this.prisma.projectMember.findMany({ where: { userId }, select: { projectId: true, participantPrefix: true } })).map(
        (m) => [m.projectId, m],
      ),
    );
    const results: SyncSubmissionResult[] = [];
    for (const [index, raw] of items.entries()) {
      const parsed = syncParticipantItemSchema.safeParse(raw);
      if (!parsed.success) {
        results.push(invalid(index, raw, parsed.error));
        continue;
      }
      results.push(await this.storeParticipant(index, userId, parsed.data, memberships.get(parsed.data.projectId)));
    }
    return summarize(results);
  }

  private async storeParticipant(
    index: number,
    userId: string,
    item: SyncParticipantItem,
    membership: { participantPrefix: string | null } | undefined,
  ): Promise<SyncSubmissionResult> {
    const reject = (e: SyncItemError): SyncSubmissionResult => ({ index, id: item.id, status: 'rejected', errors: [e] });
    // Not a member: the same answer as for a project that doesn't exist.
    if (!membership) return reject(error('invalid_item', 'projectId: not a project you belong to'));
    const code = parseParticipantCode(item.code);
    if (!membership.participantPrefix || code?.prefix !== membership.participantPrefix) {
      return reject(
        error(
          'wrong_prefix',
          membership.participantPrefix
            ? `Your participant codes in this project start with ${membership.participantPrefix}-`
            : 'You have no participant prefix in this project yet: ask a research lead to set one',
        ),
      );
    }
    const data = {
      id: item.id,
      projectId: item.projectId,
      code: item.code,
      createdById: userId,
      consentDate: new Date(`${item.consentDate}T00:00:00Z`),
      recordingConsent: item.recordingConsent,
      consentNote: item.consentNote,
      createdAt: new Date(item.createdAt),
    };
    try {
      await this.prisma.participant.create({ data });
      return { index, id: item.id, status: 'created' };
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
    }
    // The id or the code is already taken: a retry of this very participant, or a clash.
    const stored = await this.prisma.participant.findUnique({ where: { id: item.id } });
    if (stored) {
      const same =
        stored.createdById === userId &&
        stored.projectId === data.projectId &&
        stored.code === data.code &&
        stored.consentDate.getTime() === data.consentDate.getTime() &&
        stored.recordingConsent === data.recordingConsent &&
        stored.consentNote === data.consentNote &&
        stored.createdAt.getTime() === data.createdAt.getTime();
      return same
        ? { index, id: item.id, status: 'duplicate' }
        : reject(error('id_conflict', 'This participant id is already in use. Give this participant a new id.'));
    }
    return reject(error('code_taken', `Another participant of this project already has the code ${item.code}`));
  }

  /** GET /sync/participants: the participants this user added, in projects they still belong to. */
  async myParticipants(userId: string): Promise<{ participants: SyncParticipant[] }> {
    const rows = await this.prisma.participant.findMany({
      where: { createdById: userId, project: { members: { some: { userId } } } },
      orderBy: [{ projectId: 'asc' }, { code: 'asc' }],
    });
    return {
      participants: rows.map((p) => ({
        id: p.id,
        projectId: p.projectId,
        code: p.code,
        consentDate: p.consentDate.toISOString().slice(0, 10),
        recordingConsent: p.recordingConsent,
        consentNote: p.consentNote,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  // -------------------------------------------------------------------------
  // POST /sync/interviews
  // -------------------------------------------------------------------------

  /**
   * Stores finished interviews (entries and recording details; the audio files
   * follow with PUT /sync/recordings/:id). The participant must be one this
   * user may use, in the same project as the interview guide.
   */
  async syncInterviews(userId: string, items: unknown[]): Promise<SyncItemsResponse> {
    const results: SyncSubmissionResult[] = [];
    for (const [index, raw] of items.entries()) {
      const parsed = syncInterviewItemSchema.safeParse(raw);
      if (!parsed.success) {
        results.push(invalid(index, raw, parsed.error));
        continue;
      }
      results.push(await this.storeInterview(index, userId, parsed.data));
    }
    return summarize(results);
  }

  private async storeInterview(index: number, userId: string, item: SyncInterviewItem): Promise<SyncSubmissionResult> {
    const reject = (e: SyncItemError): SyncSubmissionResult => ({ index, id: item.id, status: 'rejected', errors: [e] });
    const memberships = await this.prisma.projectMember.findMany({ where: { userId }, select: { projectId: true, role: true } });
    const roles = new Map(memberships.map((m) => [m.projectId, m.role]));

    // The guide: a published interview guide of one of the user's projects.
    const version = await this.prisma.formVersion.findFirst({
      where: { id: item.formVersionId, form: { projectId: { in: [...roles.keys()] } } },
      select: { publishedAt: true, schemaJson: true, form: { select: { projectId: true, kind: true } } },
    });
    if (!version) return reject(error('unknown_form_version', `Form version ${item.formVersionId} does not exist`));
    if (!version.publishedAt) {
      return reject(error('form_version_not_published', 'Only published interview guides can be used'));
    }
    if (version.form.kind !== 'INTERVIEW_GUIDE') {
      return reject(error('invalid_item', 'formVersionId: this form is a survey, not an interview guide'));
    }
    // Erased for good by a research lead (Phase 11b): the phone drops its copy.
    // Checked only now, with the guide known to be in one of the user's
    // projects; erased in another project, it is just an id in use.
    const erased = await this.prisma.erasedItem.findUnique({ where: { kind_itemId: { kind: 'INTERVIEW', itemId: item.id } }, select: { projectId: true } });
    if (erased) {
      return reject(
        erased.projectId === version.form.projectId
          ? error('erased', ERASED)
          : error('id_conflict', 'This interview (or one of its recordings) has an id that is already in use.'),
      );
    }
    // The participant: same project; their own, or any in a project they lead.
    const participant = await this.prisma.participant.findUnique({ where: { id: item.participantId } });
    const usable =
      participant &&
      participant.projectId === version.form.projectId &&
      (participant.createdById === userId || roles.get(participant.projectId) === 'OWNER');
    if (!participant || !usable) {
      return reject(error('unknown_participant', `Participant ${item.participantId} is not one you can use`));
    }
    if (item.recordings.length > 0 && !participant.recordingConsent) {
      return reject(error('no_recording_consent', `${participant.code} did not agree to be recorded: send the interview without recordings`));
    }
    const questionIds = new Set((version.schemaJson as FormDefinition).questions.map((q) => q.id));
    const unknown = item.entries.find((e) => e.questionId !== null && !questionIds.has(e.questionId));
    if (unknown) {
      return reject({ questionId: unknown.questionId, code: 'unknown_question', message: `The guide has no question "${unknown.questionId}"` });
    }

    // A recording id of an erased interview whose file is still waiting to be
    // deleted can't be used again (that file would be deleted in its place).
    if (item.recordings.length > 0) {
      const waiting = await this.prisma.fileToDelete.findFirst({ where: { name: { in: item.recordings.map((r) => r.id) } }, select: { name: true } });
      if (waiting) return reject(error('id_conflict', 'This interview (or one of its recordings) has an id that is already in use.'));
    }

    const entries = item.entries.map((e) => ({ ...e })) as Prisma.InputJsonArray;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.interview.create({
          data: {
            id: item.id,
            participantId: item.participantId,
            formVersionId: item.formVersionId,
            interviewerId: userId,
            startedAt: new Date(item.startedAt),
            endedAt: new Date(item.endedAt),
            entriesJson: entries,
          },
        });
        if (item.recordings.length > 0) {
          await tx.recording.createMany({ data: item.recordings.map((r) => ({ ...r, interviewId: item.id })) });
        }
      });
      return { index, id: item.id, status: 'created' };
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
    }
    // Already stored: a retry (same content, same interviewer), or a clash.
    // voided-ok: a retry of a voided interview is still the same interview ("duplicate").
    const stored = await this.prisma.interview.findUnique({ where: { id: item.id }, include: { recordings: true } });
    const same =
      stored &&
      stored.interviewerId === userId &&
      stored.participantId === item.participantId &&
      stored.formVersionId === item.formVersionId &&
      stored.startedAt.getTime() === new Date(item.startedAt).getTime() &&
      stored.endedAt.getTime() === new Date(item.endedAt).getTime() &&
      canonicalJson(stored.entriesJson) === canonicalJson(item.entries) &&
      canonicalJson(
        stored.recordings
          .map(({ id, entryKey, mimeType, durationMs, byteSize, sha256, startMs }) => ({
            id, entryKey, mimeType, durationMs, byteSize, sha256, ...(startMs === null ? {} : { startMs }),
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      ) === canonicalJson([...item.recordings].sort((a, b) => a.id.localeCompare(b.id)));
    return same
      ? { index, id: item.id, status: 'duplicate' }
      : reject(error('id_conflict', 'This interview (or one of its recordings) has an id that is already in use.'));
  }

  // -------------------------------------------------------------------------
  // PUT /sync/recordings/:id
  // -------------------------------------------------------------------------

  /**
   * Receives a recording's file. Only the interviewer who recorded it (and is
   * still in the project) may send it. The file must be exactly the size and
   * SHA-256 announced with the interview; it is written to a temporary file
   * and only then moved into place, so a broken upload never leaves half a
   * file. Sending it again after it arrived is harmless.
   */
  async receiveRecording(userId: string, id: string, body: Readable): Promise<{ id: string; uploaded: true }> {
    // voided-ok: a voided interview's audio is still kept (it can be restored).
    const recording = await this.prisma.recording.findFirst({
      where: { id, interview: { interviewerId: userId, participant: { project: { members: { some: { userId } } } } } },
    });
    if (!recording) {
      body.resume(); // read and drop the body
      throw new NotFoundException('Recording not found.');
    }
    if (recording.uploadedAt) {
      body.resume();
      return { id, uploaded: true };
    }
    // Sent again while an earlier try is still open (a phone that lost its
    // connection): the new one counts. And only a few at once for each person.
    this.uploads.get(id)?.stop.abort();
    if ([...this.uploads].filter(([other, u]) => other !== id && u.userId === userId).length >= MAX_UPLOADS_AT_ONCE) {
      body.resume();
      throw new HttpException('Too many recordings are being sent at once. Try again in a moment.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const upload = { userId, stop: new AbortController() };
    this.uploads.set(id, upload);
    try {
      await this.storeRecording(recording, body, upload.stop.signal);
    } finally {
      if (this.uploads.get(id) === upload) this.uploads.delete(id);
    }
    // Only the first upload sets it (another may have finished meanwhile: the same file).
    const { count } = await this.prisma.recording.updateMany({ where: { id, uploadedAt: null }, data: { uploadedAt: new Date() } });
    // voided-ok: whether the row still exists at all (a voided interview keeps its audio).
    if (count === 0 && !(await this.prisma.recording.findUnique({ where: { id }, select: { id: true } }))) {
      // Erased while it was arriving (Phase 11b): the file must not stay behind.
      await rm(join(this.recordingsDir, id), { force: true });
      throw new NotFoundException('Recording not found.');
    }
    return { id, uploaded: true };
  }

  /** Writes the file beside its place, checks it, and only then moves it there. */
  private async storeRecording(recording: { id: string; byteSize: number; sha256: string }, body: Readable, signal: AbortSignal): Promise<void> {
    const { id } = recording;
    await mkdir(this.recordingsDir, { recursive: true });
    const temporary = join(this.recordingsDir, `${id}.${randomUUID()}.part`);
    const hash = createHash('sha256');
    let size = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > recording.byteSize) {
          callback(new PayloadTooLargeException(`This recording is ${recording.byteSize} bytes; more was sent.`));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(body, counter, createWriteStream(temporary), { signal });
      if (size !== recording.byteSize || hash.digest('hex') !== recording.sha256) {
        throw new UnprocessableEntityException("The file doesn't match the recording (size or checksum): send it again.");
      }
      await rename(temporary, join(this.recordingsDir, id));
    } catch (e) {
      await rm(temporary, { force: true });
      if (signal.aborted) throw new ConflictException('This recording is being sent again.');
      throw e;
    }
  }

  /** Stops the uploads of these recordings that are arriving now (their interview is being erased). */
  stopUploads(ids: string[]): void {
    for (const id of ids) this.uploads.get(id)?.stop.abort();
  }

  /** Deletes half-received files left behind when the API was stopped in the middle of an upload. */
  async removeAbandonedUploads(now = Date.now()): Promise<number> {
    let removed = 0;
    for (const name of await readdir(this.recordingsDir).catch(() => [] as string[])) {
      if (!/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.part$/.test(name)) continue;
      const path = join(this.recordingsDir, name);
      const info = await stat(path).catch(() => null);
      if (!info || now - info.mtimeMs < ABANDONED_AFTER_MS) continue;
      await rm(path, { force: true });
      removed += 1;
    }
    if (removed > 0) this.logger.log(`Removed ${removed} half-received recording(s)`);
    return removed;
  }

  onModuleInit() {
    const clean = () => void this.removeAbandonedUploads().catch((e: Error) => this.logger.warn(`Could not clean up: ${e.message}`));
    clean();
    this.cleaning = setInterval(clean, 60 * 60_000);
    this.cleaning.unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleaning);
  }

  // -------------------------------------------------------------------------
  // Reading (dashboard)
  // -------------------------------------------------------------------------

  /** GET /projects/:projectId/participants: research leads see all; field workers their own. */
  async list(membership: Membership): Promise<ParticipantSummary[]> {
    const rows = await this.prisma.participant.findMany({
      where: visibleParticipants(membership),
      orderBy: [{ code: 'asc' }],
      include: {
        createdBy: { select: { id: true, name: true } },
        _count: { select: { submissions: { where: notVoided }, interviews: { where: notVoided } } },
      },
    });
    return rows.map((p) => ({
      id: p.id,
      code: p.code,
      createdBy: p.createdBy,
      consentDate: p.consentDate.toISOString().slice(0, 10),
      recordingConsent: p.recordingConsent,
      consentNote: p.consentNote,
      createdAt: p.createdAt.toISOString(),
      surveyCount: p._count.submissions,
      interviewCount: p._count.interviews,
    }));
  }

  /** GET /projects/:projectId/participants/:id: their surveys and interviews (a field worker: only their own). */
  async detail(membership: Membership, id: string): Promise<ParticipantDetail> {
    const mine = membership.role === 'COLLECTOR';
    const p = await this.prisma.participant.findFirst({
      where: { id, ...visibleParticipants(membership) },
      include: {
        createdBy: { select: { id: true, name: true } },
        submissions: {
          where: { ...notVoided, ...(mine ? { enumeratorId: membership.userId } : {}) },
          orderBy: { collectedAt: 'asc' },
          include: {
            enumerator: { select: { name: true } },
            formVersion: { select: { version: true, formId: true, form: { select: { title: true } } } },
          },
        },
        interviews: {
          where: { ...notVoided, ...(mine ? { interviewerId: membership.userId } : {}) },
          orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
          include: {
            interviewer: { select: { id: true, name: true } },
            recordings: true,
            formVersion: { select: { version: true, schemaJson: true, formId: true, form: { select: { title: true } } } },
            transcript: { include: { updatedBy: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    if (!p) throw new NotFoundException('Participant not found.');
    const numbers = await this.interviewNumbers(p.id);
    const voided = membership.role === 'OWNER' ? await this.voidedOf(p.id) : [];
    return {
      id: p.id,
      code: p.code,
      createdBy: p.createdBy,
      consentDate: p.consentDate.toISOString().slice(0, 10),
      recordingConsent: p.recordingConsent,
      consentNote: p.consentNote,
      createdAt: p.createdAt.toISOString(),
      surveyCount: p.submissions.length,
      interviewCount: p.interviews.length,
      surveys: p.submissions.map((s) => ({
        id: s.id,
        formId: s.formVersion.formId,
        formTitle: s.formVersion.form.title,
        version: s.formVersion.version,
        enumeratorName: s.enumerator.name,
        collectedAt: s.collectedAt.toISOString(),
      })),
      interviews: p.interviews.map((i): InterviewView => {
        const questions = (i.formVersion.schemaJson as FormDefinition).questions;
        const labels = new Map(questions.map((q) => [q.id, q.label]));
        const entries = i.entriesJson as StoredEntry[];
        const chapters = entryLabels(entries, questions.map((q) => q.id));
        const number = numbers.get(i.id) ?? 1;
        const { parts, starts } = audioOf(p.code, { startedAt: i.startedAt, number, entries }, i.recordings);
        return {
          id: i.id,
          number,
          zipFileName: interviewZipFileName({ code: p.code, startedAt: i.startedAt.toISOString(), interviewNumber: number }),
          transcript: i.transcript ? toTranscriptView(i.transcript) : null,
          transcriptFileName: transcriptFileName({ code: p.code, startedAt: i.startedAt.toISOString(), interviewNumber: number }),
          guideTitle: i.formVersion.form.title,
          guideFormId: i.formVersion.formId,
          version: i.formVersion.version,
          interviewer: i.interviewer,
          startedAt: i.startedAt.toISOString(),
          endedAt: i.endedAt.toISOString(),
          recordings: parts.map((r) => ({
            id: r.id,
            entryKey: r.entryKey,
            mimeType: r.mimeType,
            durationMs: r.durationMs,
            byteSize: r.byteSize,
            uploaded: r.uploadedAt !== null,
            startMs: r.startMs,
            fileName: r.fileName,
          })),
          entries: entries.map((e) => ({
            key: e.key,
            questionId: e.questionId,
            parentKey: e.parentKey,
            question: e.questionId ? (labels.get(e.questionId) ?? e.questionId) : (e.prompt ?? 'Follow-up'),
            chapterLabel: chapters.get(e.key) ?? 'Q',
            notes: e.notes,
            startMs: starts.get(e.key) ?? null,
          })),
        };
      }),
      voided,
    };
  }

  /**
   * A participant's voided surveys and interviews (Phase 11b), newest voided
   * first: what, when, by whom and why. Never their content. Research leads only.
   */
  private async voidedOf(participantId: string): Promise<VoidedItem[]> {
    const by = { voidedBy: { select: { id: true, name: true } } } as const;
    const [surveys, interviews] = await Promise.all([
      // voided-ok: this lists the voided ones.
      this.prisma.submission.findMany({
        where: { participantId, voidedAt: { not: null } },
        select: { id: true, collectedAt: true, voidedAt: true, voidReason: true, ...by, formVersion: { select: { form: { select: { title: true } } } } },
      }),
      // voided-ok: this lists the voided ones.
      this.prisma.interview.findMany({
        where: { participantId, voidedAt: { not: null } },
        select: { id: true, startedAt: true, voidedAt: true, voidReason: true, ...by, formVersion: { select: { form: { select: { title: true } } } } },
      }),
    ]);
    const item = (
      kind: VoidedItem['kind'],
      row: { id: string; voidedAt: Date | null; voidReason: string | null; voidedBy: { id: string; name: string } | null; formVersion: { form: { title: string } } },
      collectedAt: Date,
    ): VoidedItem => ({
      kind,
      id: row.id,
      title: row.formVersion.form.title,
      collectedAt: collectedAt.toISOString(),
      voidedAt: row.voidedAt!.toISOString(),
      voidedBy: row.voidedBy!,
      reason: row.voidReason ?? '',
    });
    return [
      ...surveys.map((s) => item('SURVEY', s, s.collectedAt)),
      ...interviews.map((i) => item('INTERVIEW', i, i.startedAt)),
    ].sort((a, b) => b.voidedAt.localeCompare(a.voidedAt));
  }

  /**
   * An interview of this project the caller may work on: research leads any,
   * a field worker only their own. (The same rule as for its recordings.)
   */
  private visibleInterview(membership: Membership, id: string): Prisma.InterviewWhereInput {
    return {
      id,
      ...notVoided,
      participant: { projectId: membership.projectId },
      ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),
    };
  }

  /**
   * Saves an interview's transcript (empty text removes it). Refused (409) if
   * someone saved a newer version since `baseUpdatedAt`, so nobody's
   * corrections are silently overwritten. Compare-and-set in one statement:
   * two saves at the same moment can't both win.
   */
  async saveTranscript(membership: Membership, interviewId: string, input: SaveTranscriptInput): Promise<TranscriptView | null> {
    const interview = await this.prisma.interview.findFirst({ where: this.visibleInterview(membership, interviewId), select: { id: true } });
    if (!interview) throw new NotFoundException('Interview not found.');
    const text = input.text.replace(/\r\n?/g, '\n');
    const base = input.baseUpdatedAt ? new Date(input.baseUpdatedAt) : null;
    const changedMeanwhile = async () => {
      const now = await this.prisma.transcript.findUnique({
        where: { interviewId, interview: notVoided },
        include: { updatedBy: { select: { name: true } } },
      });
      return new ConflictException(
        now
          ? `${now.updatedBy.name} saved this transcript at ${now.updatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC, after you opened it. Copy your changes, reload the page, and add them to the newer version.`
          : 'This transcript was removed after you opened it. Copy your changes and reload the page.',
      );
    };

    if (text.trim() === '') {
      if (!base) return null;
      const { count } = await this.prisma.transcript.deleteMany({ where: { interviewId, updatedAt: base } });
      if (count === 0) throw await changedMeanwhile();
      return null;
    }
    const now = new Date();
    if (!base) {
      try {
        await this.prisma.transcript.create({ data: { interviewId, text, updatedById: membership.userId, updatedAt: now } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw await changedMeanwhile();
        throw e;
      }
    } else {
      const { count } = await this.prisma.transcript.updateMany({
        where: { interviewId, updatedAt: base },
        data: { text, updatedById: membership.userId, updatedAt: now },
      });
      if (count === 0) throw await changedMeanwhile();
    }
    const saved = await this.prisma.transcript.findUniqueOrThrow({
      where: { interviewId, interview: notVoided },
      include: { updatedBy: { select: { id: true, name: true } } },
    });
    return toTranscriptView(saved);
  }

  /** The transcript as a text file named for the interview, for GET .../transcript.txt. */
  async transcriptFile(membership: Membership, interviewId: string): Promise<{ fileName: string; text: string }> {
    const interview = await this.prisma.interview.findFirst({
      where: this.visibleInterview(membership, interviewId),
      include: { transcript: true, participant: { select: { id: true, code: true } } },
    });
    if (!interview) throw new NotFoundException('Interview not found.');
    if (!interview.transcript) throw new NotFoundException('This interview has no transcript yet.');
    const number = (await this.interviewNumbers(interview.participant.id)).get(interview.id) ?? 1;
    return {
      fileName: transcriptFileName({ code: interview.participant.code, startedAt: interview.startedAt.toISOString(), interviewNumber: number }),
      text: interview.transcript.text,
    };
  }

  /** 1, 2, 3... for a participant's interviews, oldest first (all of them, so names never change with who asks). */
  private async interviewNumbers(participantId: string): Promise<Map<string, number>> {
    // voided-ok: numbers never change when one is voided or restored.
    const all = await this.prisma.interview.findMany({
      where: { participantId },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return new Map(all.map((i, index) => [i.id, index + 1]));
  }

  /**
   * Every uploaded recording of an interview of this project (a field worker:
   * only their own interviews), with their download names, for
   * GET /projects/:projectId/interviews/:id/recordings.zip.
   */
  async interviewRecordings(membership: Membership, id: string): Promise<{ fileName: string; files: ZipFile[] }> {
    const interview = await this.prisma.interview.findFirst({
      where: {
        id,
        ...notVoided,
        participant: { projectId: membership.projectId },
        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),
      },
      include: {
        participant: { select: { id: true, code: true } },
        recordings: true,
      },
    });
    if (!interview) throw new NotFoundException('Interview not found.');
    const number = (await this.interviewNumbers(interview.participant.id)).get(interview.id) ?? 1;
    const { parts } = audioOf(
      interview.participant.code,
      { startedAt: interview.startedAt, number, entries: interview.entriesJson as StoredEntry[] },
      interview.recordings,
    );
    // A part still on the phone keeps its number, so the names never change later.
    const uploaded = parts.filter((r) => r.uploadedAt !== null);
    if (uploaded.length === 0) throw new GoneException('No recording of this interview has been uploaded from the phone yet.');
    const files: ZipFile[] = [];
    for (const r of uploaded) {
      // Named by the recording's id, never by user input.
      const path = join(this.recordingsDir, r.id);
      try {
        await stat(path);
      } catch {
        throw new GoneException('A file of this interview is missing on the server.');
      }
      files.push({ name: r.fileName, path });
    }
    return {
      fileName: interviewZipFileName({ code: interview.participant.code, startedAt: interview.startedAt.toISOString(), interviewNumber: number }),
      files,
    };
  }

  /**
   * The audio file of a recording of this project (a field worker: only their
   * own interviews), for GET /projects/:projectId/recordings/:id/audio.
   */
  async recordingFile(membership: Membership, id: string): Promise<{ path: string; mimeType: string; byteSize: number }> {
    const recording = await this.prisma.recording.findFirst({
      where: {
        id,
        interview: {
          ...notVoided,
          participant: { projectId: membership.projectId },
          ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),
        },
      },
    });
    if (!recording) throw new NotFoundException('Recording not found.');
    if (!recording.uploadedAt) {
      throw new GoneException('This recording has not been uploaded from the phone yet.');
    }
    // Named by the recording's id (a UUID checked by the route), never by user input.
    const path = join(this.recordingsDir, recording.id);
    try {
      await stat(path);
    } catch {
      throw new GoneException('The file for this recording is missing.');
    }
    return { path, mimeType: recording.mimeType, byteSize: recording.byteSize };
  }

  /** A readable stream of part of a file (for HTTP Range requests: seeking in an audio player). */
  static readRange(path: string, start: number, end: number): Readable {
    return createReadStream(path, { start, end });
  }
}

/** Parses "bytes=START-END" for a file of `size` bytes; null for a whole-file request. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) throw new BadRequestException('Unsupported Range header');
  let start: number;
  let end: number;
  if (match[1] === '') {
    // "bytes=-500": the last 500 bytes.
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start > end || start >= size) throw new RangeNotSatisfiable(size);
  return { start, end };
}

/** 416: the requested part lies outside the file. */
export class RangeNotSatisfiable extends HttpException {
  constructor(readonly size: number) {
    super('Requested range not satisfiable', HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
  }
}
