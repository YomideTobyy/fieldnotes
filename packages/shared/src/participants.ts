import { z } from 'zod';
import { stableIdSchema } from './form-definition.js';
import { transcriptViewSchema } from './transcripts.js';
import { voidedItemSchema } from './removal.js';

// Participants and recorded interviews (Phase 6).
//
// A participant is a person taking part in a study, known by a code: the
// field worker's prefix and a number ("TO-001"). Each field worker numbers
// their own participants on the phone, so codes never clash, even offline.
// Consent (the day it was given, and whether they agreed to be recorded) is
// part of the participant: nothing can be collected before it.
//
// An interview follows an interview guide (open questions). For each question
// asked, and each follow-up added on the spot, there is an "entry" with the
// field worker's notes and, with consent, audio recordings.

// ---------------------------------------------------------------------------
// Codes
// ---------------------------------------------------------------------------

export const PARTICIPANT_CODE_PATTERN = /^([A-Z0-9]{1,6})-(\d{3,6})$/;

/** "TO", 7 -> "TO-007". */
export function participantCode(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(3, '0')}`;
}

/** "TO-007" -> { prefix: "TO", number: 7 }; null if it isn't a participant code. */
export function parseParticipantCode(code: string): { prefix: string; number: number } | null {
  const match = PARTICIPANT_CODE_PATTERN.exec(code);
  return match ? { prefix: match[1]!, number: Number(match[2]) } : null;
}

// ---------------------------------------------------------------------------
// Uploads from the phone (POST /sync/participants, POST /sync/interviews)
// ---------------------------------------------------------------------------

const uuid = z.uuid().transform((value) => value.toLowerCase());
const timestamp = (error: string) => z.iso.datetime({ offset: true, error });

/** One participant, as the phone sends it. Strict: no other fields. */
export const syncParticipantItemSchema = z.strictObject({
  /** Made on the phone when the participant is added. Retries reuse it. */
  id: uuid,
  projectId: uuid,
  code: z.string().regex(PARTICIPANT_CODE_PATTERN, 'Must look like TO-001'),
  /** The day consent was given, YYYY-MM-DD. */
  consentDate: z.iso.date({ error: 'Must be a date written as YYYY-MM-DD' }),
  /** Whether they also agreed to be audio-recorded. */
  recordingConsent: z.boolean(),
  /** How consent was given, e.g. "signed form". */
  consentNote: z.string().trim().max(500).nullish().transform((note) => note || null),
  createdAt: timestamp('Must be an ISO 8601 timestamp with a time zone'),
});
export type SyncParticipantItem = z.infer<typeof syncParticipantItemSchema>;

export const MAX_SYNC_PARTICIPANTS = 100;
export const syncParticipantsRequestSchema = z.strictObject({
  participants: z.array(z.unknown()).min(1).max(MAX_SYNC_PARTICIPANTS),
});

/** Audio formats a phone (or the web build) records in. */
export const RECORDING_MIME_TYPES = [
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/mpeg',
  'audio/webm',
  'audio/ogg',
  'audio/wav',
] as const;
/** The largest single recording accepted (an hour of good-quality speech is ~30 MB). */
export const MAX_RECORDING_BYTES = 200 * 1024 * 1024;
const MAX_DURATION_MS = 6 * 60 * 60 * 1000;
/** Fits the database's whole numbers (about 24 days). */
const MAX_TIMELINE_MS = 2_000_000_000;

const entryKeySchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Letters, digits, "_" and "-" only');

/**
 * One entry of an interview: a guide question that was asked (questionId),
 * or a follow-up the field worker added (parentKey: the entry it follows up,
 * prompt: what they asked). Notes are the field worker's own observations.
 */
export const interviewEntrySchema = z
  .strictObject({
    key: entryKeySchema,
    questionId: stableIdSchema.nullable(),
    parentKey: entryKeySchema.nullable(),
    prompt: z.string().trim().max(1000).nullable(),
    notes: z.string().max(5000),
    /** Offset in the interview-wide recording, in milliseconds. Older interviews omit it. */
    startMs: z.number().int().min(0).nullable().optional(),
  })
  .refine((entry) => (entry.questionId === null) !== (entry.parentKey === null), {
    message: 'An entry is either a guide question (questionId) or a follow-up (parentKey)',
  });
export type InterviewEntry = z.infer<typeof interviewEntrySchema>;

/** A recording's details; the file itself is uploaded separately (PUT /sync/recordings/:id). */
export const recordingMetaSchema = z.strictObject({
  id: uuid,
  /** The entry it answers. */
  entryKey: entryKeySchema,
  mimeType: z.enum(RECORDING_MIME_TYPES),
  durationMs: z.number().int().min(0).max(MAX_DURATION_MS),
  byteSize: z.number().int().min(1).max(MAX_RECORDING_BYTES),
  /** SHA-256 of the file, lower-case hex: the upload must match it. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Must be a lower-case hex SHA-256'),
  /**
   * Where this file begins in the interview's recording, in milliseconds.
   * Sent when one recording became several files (a very long interview);
   * entries' startMs then count from the start of the first. (Phase 11)
   */
  startMs: z.number().int().min(0).max(MAX_TIMELINE_MS).optional(),
});
export type RecordingMeta = z.infer<typeof recordingMetaSchema>;

export const MAX_INTERVIEW_ENTRIES = 500;
export const MAX_INTERVIEW_RECORDINGS = 1000;

/** One finished interview, as the phone sends it. */
export const syncInterviewItemSchema = z
  .strictObject({
    id: uuid,
    participantId: uuid,
    /** The interview guide version followed. */
    formVersionId: uuid,
    startedAt: timestamp('Must be an ISO 8601 timestamp with a time zone'),
    endedAt: timestamp('Must be an ISO 8601 timestamp with a time zone'),
    entries: z.array(interviewEntrySchema).min(1, 'An interview has at least one entry').max(MAX_INTERVIEW_ENTRIES),
    recordings: z.array(recordingMetaSchema).max(MAX_INTERVIEW_RECORDINGS),
  })
  .superRefine((interview, ctx) => {
    if (Date.parse(interview.endedAt) < Date.parse(interview.startedAt)) {
      ctx.addIssue({ code: 'custom', path: ['endedAt'], message: 'Must not be before startedAt' });
    }
    const keys = new Set<string>();
    interview.entries.forEach((entry, index) => {
      if (keys.has(entry.key)) {
        ctx.addIssue({ code: 'custom', path: ['entries', index, 'key'], message: 'Each entry needs its own key' });
      }
      // A follow-up follows an entry listed before it.
      if (entry.parentKey !== null && !keys.has(entry.parentKey)) {
        ctx.addIssue({ code: 'custom', path: ['entries', index, 'parentKey'], message: 'Must be the key of an earlier entry' });
      }
      keys.add(entry.key);
    });
    const recordingIds = new Set<string>();
    interview.recordings.forEach((recording, index) => {
      if (!keys.has(recording.entryKey)) {
        ctx.addIssue({ code: 'custom', path: ['recordings', index, 'entryKey'], message: 'Must be the key of an entry' });
      }
      if (recordingIds.has(recording.id)) {
        ctx.addIssue({ code: 'custom', path: ['recordings', index, 'id'], message: 'Each recording needs its own id' });
      }
      recordingIds.add(recording.id);
    });
  });
export type SyncInterviewItem = z.infer<typeof syncInterviewItemSchema>;

export const MAX_SYNC_INTERVIEWS = 20;
export const syncInterviewsRequestSchema = z.strictObject({
  interviews: z.array(z.unknown()).min(1).max(MAX_SYNC_INTERVIEWS),
});

/** The phone's own participants (GET /sync/participants), e.g. after a reinstall. */
export const syncParticipantSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  code: z.string(),
  consentDate: z.iso.date(),
  recordingConsent: z.boolean(),
  consentNote: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type SyncParticipant = z.infer<typeof syncParticipantSchema>;
export const syncParticipantsResponseSchema = z.object({ participants: z.array(syncParticipantSchema) });

/** The answer to a PUT /sync/recordings/:id. */
export const recordingUploadResponseSchema = z.object({
  id: z.uuid(),
  /** true: the server has the whole file (now, or already from an earlier upload). */
  uploaded: z.literal(true),
});

// ---------------------------------------------------------------------------
// Reading them (dashboard)
// ---------------------------------------------------------------------------

const person = z.object({ id: z.uuid(), name: z.string() });

/** One participant in GET /projects/:projectId/participants. */
export const participantSummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  createdBy: person,
  consentDate: z.iso.date(),
  recordingConsent: z.boolean(),
  consentNote: z.string().nullable(),
  createdAt: z.iso.datetime(),
  surveyCount: z.number().int().nonnegative(),
  interviewCount: z.number().int().nonnegative(),
});
export type ParticipantSummary = z.infer<typeof participantSummarySchema>;

export const recordingViewSchema = z.object({
  id: z.uuid(),
  entryKey: z.string(),
  mimeType: z.string(),
  durationMs: z.number().int(),
  byteSize: z.number().int(),
  /** false until the phone has uploaded the file. */
  uploaded: z.boolean(),
  /** Where it begins when the interview's files are played one after another. */
  startMs: z.number().int().nonnegative(),
  /** The name it downloads as: "DW-001_2026-11-26_interview-1.m4a" ("..._part-2.m4a" when there are several). */
  fileName: z.string(),
});
export type RecordingView = z.infer<typeof recordingViewSchema>;

export const interviewViewSchema = z.object({
  id: z.uuid(),
  /** 1 for the participant's first interview, 2 for the second... */
  number: z.number().int().positive(),
  /** The name the zip of all its recordings downloads as. */
  zipFileName: z.string(),
  /** Its transcript (Phase 7), or null: none yet. */
  transcript: transcriptViewSchema.nullable(),
  /** The name the transcript downloads as. */
  transcriptFileName: z.string(),
  guideTitle: z.string(),
  guideFormId: z.uuid(),
  version: z.number().int(),
  interviewer: person,
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  /** The interview's audio, in order: normally one file. Played one after another. */
  recordings: z.array(recordingViewSchema),
  entries: z.array(
    z.object({
      key: z.string(),
      questionId: z.string().nullable(),
      parentKey: z.string().nullable(),
      /** The guide question's words (as in that version), or the follow-up as asked. */
      question: z.string(),
      /** Position in the guide, or its follow-up path, such as Q2-followup-1. */
      chapterLabel: z.string(),
      notes: z.string(),
      /** Where it begins in the interview's audio (across all its files), or null: not known. */
      startMs: z.number().int().min(0).nullable(),
    }),
  ),
});
export type InterviewView = z.infer<typeof interviewViewSchema>;

/** GET /projects/:projectId/participants/:id: the participant, their surveys and interviews. */
export const participantDetailSchema = participantSummarySchema.extend({
  surveys: z.array(
    z.object({
      id: z.uuid(),
      formId: z.uuid(),
      formTitle: z.string(),
      version: z.number().int(),
      enumeratorName: z.string(),
      collectedAt: z.iso.datetime(),
    }),
  ),
  interviews: z.array(interviewViewSchema),
  /** Phase 11b: their voided surveys and interviews (research leads only; empty for field workers). */
  voided: z.array(voidedItemSchema).default([]),
});
export type ParticipantDetail = z.infer<typeof participantDetailSchema>;

// ---------------------------------------------------------------------------
// Download names (so a downloaded file says whose it is and what it answers)
// ---------------------------------------------------------------------------

const EXTENSIONS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
};

/** The usual file extension for a recording's type ("m4a"). */
export function recordingExtension(mimeType: string): string {
  return EXTENSIONS[mimeType] ?? 'audio';
}

/**
 * A short label for each entry of an interview: "Q2" for the guide's second
 * question (its place in the guide, even if earlier ones were skipped),
 * "Q2-followup-1" for the first follow-up to it, "Q2-followup-1-1" for a
 * follow-up to that follow-up.
 */
export function entryLabels(
  entries: { key: string; questionId: string | null; parentKey: string | null }[],
  guideQuestionIds: string[],
): Map<string, string> {
  const labels = new Map<string, string>();
  const followUps = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (entry.questionId !== null) {
      const place = guideQuestionIds.indexOf(entry.questionId);
      labels.set(entry.key, `Q${place >= 0 ? place + 1 : index + 1}`);
      return;
    }
    const parent = entry.parentKey !== null ? (labels.get(entry.parentKey) ?? 'Q') : 'Q';
    const n = (followUps.get(entry.parentKey ?? '') ?? 0) + 1;
    followUps.set(entry.parentKey ?? '', n);
    labels.set(entry.key, parent.includes('-followup-') ? `${parent}-${n}` : `${parent}-followup-${n}`);
  });
  return labels;
}

interface TimedEntry {
  key: string;
  startMs?: number | null;
}
interface TimedRecording {
  id: string;
  entryKey: string;
  durationMs: number;
  startMs?: number | null;
}

/**
 * An interview's audio as one timeline (Phase 11): its files in order, each
 * with the moment it begins, and the moment each question begins (null: not
 * known, so nothing offers to jump there).
 *
 * Three kinds of interview exist:
 * - new ones: one recording, normally one file; the questions' times count
 *   from its start;
 * - the first ones (Phase 6): a file per question, so a question begins where
 *   its first file does;
 * - in between: usually one file, as now. If the recording was stopped and
 *   started again there are several, all under question 1, and the phone
 *   counted from the start of whichever file was running, so which moment is
 *   meant can't be known: the files are parts in order, without jumps.
 */
export function interviewTimeline<R extends TimedRecording>(
  entries: TimedEntry[],
  recordings: R[],
): { parts: (R & { startMs: number })[]; starts: Map<string, number | null> } {
  const placed = recordings.length > 0 && recordings.every((r) => r.startMs != null);
  const place = new Map(entries.map((e, index) => [e.key, index]));
  // Ids made by the app sort in the order they were recorded (UUID v7).
  const ordered = [...recordings].sort(
    (a, b) =>
      (placed ? a.startMs! - b.startMs! : (place.get(a.entryKey) ?? 0) - (place.get(b.entryKey) ?? 0)) || a.id.localeCompare(b.id),
  );
  let at = 0;
  const parts = ordered.map((recording) => {
    const part = { ...recording, startMs: at };
    at += recording.durationMs;
    return part;
  });
  const timed = (placed || recordings.length === 1) && entries.some((e) => e.startMs != null);
  const starts = new Map(
    entries.map((e) => [e.key, (timed ? e.startMs : parts.find((part) => part.entryKey === e.key)?.startMs) ?? null] as const),
  );
  return { parts, starts };
}

const day = (iso: string) => iso.slice(0, 10);

/** "DW-001_2026-11-26_interview-1.m4a", or "..._interview-1_part-2.m4a" when the interview has several files. */
export function recordingFileName(input: {
  code: string;
  startedAt: string;
  interviewNumber: number;
  mimeType: string;
  /** 1 for the first of several files. Left out when there is only one. */
  part?: number;
}): string {
  const part = input.part ? `_part-${input.part}` : '';
  return `${input.code}_${day(input.startedAt)}_interview-${input.interviewNumber}${part}.${recordingExtension(input.mimeType)}`;
}

/** "DW-001_2026-11-26_interview-1_recordings.zip" */
export function interviewZipFileName(input: { code: string; startedAt: string; interviewNumber: number }): string {
  return `${input.code}_${day(input.startedAt)}_interview-${input.interviewNumber}_recordings.zip`;
}

/** A download name safe to put in a header: letters, digits, ".", "_" and "-" only. */
export const DOWNLOAD_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
