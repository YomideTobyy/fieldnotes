import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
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
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  entryLabels,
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
} from '@fieldnotes/shared';
import { Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ZipFile } from './zip.js';

type StoredEntry = { key: string; questionId: string | null; parentKey: string | null; prompt: string | null; notes: string; startMs?: number | null };
type StoredRecording = { id: string; entryKey: string; mimeType: string; uploadedAt: Date | null };

/**
 * Each recording's download name. Takes are numbered per entry in the order
 * they were recorded: recording ids made by the app are time-ordered
 * (UUID v7), so sorting by id gives that order.
 */
function recordingNames(
  code: string,
  interview: { startedAt: Date; number: number; entries: StoredEntry[]; guideQuestionIds: string[] },
  recordings: StoredRecording[],
): Map<string, string> {
  const labels = entryLabels(interview.entries, interview.guideQuestionIds);
  const continuous = recordings.length === 1 && interview.entries.some((entry) => entry.startMs != null);
  const names = new Map<string, string>();
  const takes = new Map<string, number>();
  for (const r of [...recordings].sort((a, b) => a.id.localeCompare(b.id))) {
    const take = (takes.get(r.entryKey) ?? 0) + 1;
    takes.set(r.entryKey, take);
    names.set(
      r.id,
      recordingFileName({
        code,
        startedAt: interview.startedAt.toISOString(),
        interviewNumber: interview.number,
        entryLabel: labels.get(r.entryKey) ?? 'entry',
        take,
        mimeType: r.mimeType,
        continuous,
      }),
    );
  }
  return names;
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
export class ParticipantsService {
  private readonly recordingsDir: string;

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
          .map(({ id, entryKey, mimeType, durationMs, byteSize, sha256 }) => ({ id, entryKey, mimeType, durationMs, byteSize, sha256 }))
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
      await pipeline(body, counter, createWriteStream(temporary));
      if (size !== recording.byteSize || hash.digest('hex') !== recording.sha256) {
        throw new UnprocessableEntityException("The file doesn't match the recording (size or checksum): send it again.");
      }
      await rename(temporary, join(this.recordingsDir, id));
    } catch (e) {
      await rm(temporary, { force: true });
      throw e;
    }
    // Only the first upload sets it (another may have finished meanwhile: the same file).
    await this.prisma.recording.updateMany({ where: { id, uploadedAt: null }, data: { uploadedAt: new Date() } });
    return { id, uploaded: true };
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
        _count: { select: { submissions: true, interviews: true } },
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
          where: mine ? { enumeratorId: membership.userId } : {},
          orderBy: { collectedAt: 'asc' },
          include: {
            enumerator: { select: { name: true } },
            formVersion: { select: { version: true, formId: true, form: { select: { title: true } } } },
          },
        },
        interviews: {
          where: mine ? { interviewerId: membership.userId } : {},
          orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
          include: {
            interviewer: { select: { id: true, name: true } },
            recordings: true,
            formVersion: { select: { version: true, schemaJson: true, formId: true, form: { select: { title: true } } } },
            transcript: { include: { updatedBy: { select: { id: true, name: true } } } },
          },
        },
        _count: { select: { submissions: true, interviews: true } },
      },
    });
    if (!p) throw new NotFoundException('Participant not found.');
    const numbers = await this.interviewNumbers(p.id);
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
        const continuousRecording = i.recordings.length === 1 && entries.some((entry) => entry.startMs != null);
        const fileNames = recordingNames(
          p.code,
          { startedAt: i.startedAt, number, entries, guideQuestionIds: questions.map((q) => q.id) },
          i.recordings,
        );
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
          recordings:
            continuousRecording
              ? i.recordings.map((r) => ({
                  id: r.id,
                  entryKey: r.entryKey,
                  mimeType: r.mimeType,
                  durationMs: r.durationMs,
                  byteSize: r.byteSize,
                  uploaded: r.uploadedAt !== null,
                  fileName: fileNames.get(r.id)!,
                }))
              : [],
          entries: entries.map((e) => ({
            key: e.key,
            questionId: e.questionId,
            parentKey: e.parentKey,
            question: e.questionId ? (labels.get(e.questionId) ?? e.questionId) : (e.prompt ?? 'Follow-up'),
            chapterLabel: chapters.get(e.key) ?? 'Q',
            notes: e.notes,
            startMs: e.startMs ?? null,
            recordings: continuousRecording ? [] : i.recordings
              .filter((r) => r.entryKey === e.key)
              .sort((a, b) => a.id.localeCompare(b.id))
              .map((r) => ({
                id: r.id,
                entryKey: r.entryKey,
                mimeType: r.mimeType,
                durationMs: r.durationMs,
                byteSize: r.byteSize,
                uploaded: r.uploadedAt !== null,
                fileName: fileNames.get(r.id)!,
              })),
          })),
        };
      }),
    };
  }

  /**
   * An interview of this project the caller may work on: research leads any,
   * a field worker only their own. (The same rule as for its recordings.)
   */
  private visibleInterview(membership: Membership, id: string): Prisma.InterviewWhereInput {
    return {
      id,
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
        where: { interviewId },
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
      where: { interviewId },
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
        participant: { projectId: membership.projectId },
        ...(membership.role === 'COLLECTOR' ? { interviewerId: membership.userId } : {}),
      },
      include: {
        participant: { select: { id: true, code: true } },
        recordings: true,
        formVersion: { select: { schemaJson: true } },
      },
    });
    if (!interview) throw new NotFoundException('Interview not found.');
    const uploaded = interview.recordings.filter((r) => r.uploadedAt !== null);
    if (uploaded.length === 0) throw new GoneException('No recording of this interview has been uploaded from the phone yet.');
    const number = (await this.interviewNumbers(interview.participant.id)).get(interview.id) ?? 1;
    const names = recordingNames(
      interview.participant.code,
      {
        startedAt: interview.startedAt,
        number,
        entries: interview.entriesJson as StoredEntry[],
        guideQuestionIds: (interview.formVersion.schemaJson as FormDefinition).questions.map((q) => q.id),
      },
      interview.recordings,
    );
    // In the order of the interview (question, its follow-ups, the next...), then by take.
    const place = new Map((interview.entriesJson as StoredEntry[]).map((e, index) => [e.key, index]));
    const ordered = [...uploaded].sort(
      (a, b) => (place.get(a.entryKey) ?? 0) - (place.get(b.entryKey) ?? 0) || a.id.localeCompare(b.id),
    );
    const files: ZipFile[] = [];
    for (const r of ordered) {
      // Named by the recording's id, never by user input.
      const path = join(this.recordingsDir, r.id);
      try {
        await stat(path);
      } catch {
        throw new GoneException('A file of this interview is missing on the server.');
      }
      files.push({ name: names.get(r.id)!, path });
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
