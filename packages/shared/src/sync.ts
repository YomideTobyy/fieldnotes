import { z } from 'zod';
import type { AnswerErrorCode } from './answers.js';
import { formKindSchema, storedFormDefinitionSchema } from './forms.js';
import { projectRoleSchema } from './projects.js';

// Request and response shapes for the enumerator sync API (used by the phone).

// ---------------------------------------------------------------------------
// GET /sync/forms?since=<serverTime from the previous call>
// ---------------------------------------------------------------------------

/**
 * How far before `since` each query reaches back. A version's publishedAt is
 * stamped a moment before its transaction commits, so a sync running in that
 * moment cannot see it yet. Reaching back covers that gap; it must be longer
 * than any publish transaction can take (Prisma's default limit is 5 s).
 * As a result a version can be sent more than once: store versions by id.
 */
export const SYNC_OVERLAP_MS = 60_000;

/** Timestamps outside years 1-9999 (UTC) cannot be stored, so they are rejected up front. */
export const EARLIEST_TIMESTAMP_MS = Date.parse('0001-01-01T00:00:00Z');
export const LATEST_TIMESTAMP_MS = Date.parse('9999-12-31T23:59:59.999Z');

/** An ISO 8601 timestamp with a time zone (Z or +hh:mm), within years 1-9999 UTC. */
function timestampSchema(error: string) {
  return z.iso.datetime({ offset: true, error }).refine((value) => {
    const ms = Date.parse(value);
    return ms >= EARLIEST_TIMESTAMP_MS && ms <= LATEST_TIMESTAMP_MS;
  }, 'Must be between the years 1 and 9999 (UTC)');
}

/**
 * A UUID in lower case. Postgres stores UUIDs lower-case, and some platforms
 * (e.g. iOS) generate them upper-case; normalizing keeps every comparison exact.
 */
const uuidSchema = z.uuid().transform((value) => value.toLowerCase());

export const syncFormsQuerySchema = z.object({
  /** The serverTime from the previous response. Omit it on first sync. */
  since: timestampSchema('Must be the serverTime from a previous sync').optional(),
});
export type SyncFormsQuery = z.infer<typeof syncFormsQuerySchema>;

export const syncFormVersionSchema = z.object({
  /** The FormVersion id: send it as formVersionId with each submission. */
  id: z.uuid(),
  formId: z.uuid(),
  /** The project this form belongs to (see `projects` in the response for its name). */
  projectId: z.uuid(),
  /** SURVEY (filled in) or INTERVIEW_GUIDE (asked in a recorded interview). */
  kind: formKindSchema,
  title: z.string(),
  version: z.number().int().positive(),
  schemaJson: storedFormDefinitionSchema,
  publishedAt: z.iso.datetime(),
});
export type SyncFormVersion = z.infer<typeof syncFormVersionSchema>;

export const syncProjectSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: projectRoleSchema,
  /** This user's participant prefix in the project (e.g. "TO"); null: not set yet, so no new participants. */
  participantPrefix: z.string().nullable(),
  /** The highest number already used with that prefix on the server (0: none), so a reinstalled phone continues after it. */
  lastParticipantNumber: z.number().int().nonnegative(),
});
export type SyncProject = z.infer<typeof syncProjectSchema>;

export const syncFormsResponseSchema = z.object({
  /** Store this and send it as `since` next time. Taken from the server's clock. */
  serverTime: z.iso.datetime(),
  /**
   * Every project the user belongs to now, always in full. Forms of a project
   * missing here (the user left or was removed) should be hidden on the phone.
   * A project joined since the last sync has all its versions in `versions`.
   */
  projects: z.array(syncProjectSchema),
  /** Oldest first. May repeat versions from the previous sync (see SYNC_OVERLAP_MS). */
  versions: z.array(syncFormVersionSchema),
});
export type SyncFormsResponse = z.infer<typeof syncFormsResponseSchema>;

// ---------------------------------------------------------------------------
// POST /sync/submissions
// ---------------------------------------------------------------------------

export const MAX_SYNC_BATCH = 100;

/**
 * The request body limit (the API rejects larger bodies with 413 Payload Too
 * Large). Long text answers make items large, so the phone must split batches
 * by size as well as by count: at most MAX_SYNC_BATCH items AND at most this
 * many bytes of JSON.
 */
export const MAX_SYNC_REQUEST_BYTES = 1_000_000;

/**
 * The batch itself. Items are checked one by one (syncSubmissionItemSchema), so
 * that one malformed item is rejected on its own instead of failing the batch.
 */
export const syncSubmissionsRequestSchema = z.strictObject({
  submissions: z
    .array(z.unknown())
    .min(1, 'Send at least one submission')
    .max(MAX_SYNC_BATCH, `Send at most ${MAX_SYNC_BATCH} submissions per batch`),
});
export type SyncSubmissionsRequest = z.infer<typeof syncSubmissionsRequestSchema>;

/**
 * One submission. Strict: an "enumeratorId" (or any other extra key) is
 * rejected, because the enumerator always comes from the access token.
 */
export const syncSubmissionItemSchema = z.strictObject({
  /** Generated on the phone when the interview is saved. Retries reuse it. */
  id: uuidSchema,
  formVersionId: uuidSchema,
  /** { questionId: value }; checked against the form version with validateAnswers. */
  answers: z.unknown(),
  /** Phase 6: the participant this survey was filled in for (optional). */
  participantId: uuidSchema.optional(),
  /**
   * When the interview happened, by the phone's clock. Must include a time zone.
   * Not compared with the server's clock: a phone with a wrong clock still gets
   * its data stored rather than stuck.
   */
  collectedAt: timestampSchema('Must be an ISO 8601 timestamp with a time zone'),
});
export type SyncSubmissionItem = z.infer<typeof syncSubmissionItemSchema>;

export type SyncItemErrorCode =
  | AnswerErrorCode
  | 'invalid_item' // the item itself is malformed (missing field, bad UUID, extra key, ...)
  | 'unknown_form_version' // formVersionId does not exist
  | 'form_version_not_published' // formVersionId is still a draft
  | 'id_conflict' // this id is already stored with other content, or for another enumerator
  | 'unknown_participant' // participantId is not a participant this user may use in that project
  | 'not_a_survey' // a survey answer sent for an interview guide
  | 'no_recording_consent' // recordings for a participant who did not agree to be recorded
  | 'code_taken' // another participant of the project already has this code
  | 'wrong_prefix' // the code doesn't start with this user's prefix in the project
  | 'erased' // a research lead erased this survey or interview for good: drop the phone's copy (Phase 11b)
  | 'refused_by_database'; // passed the API's checks but broke a database rule (should not happen)

export interface SyncItemError {
  questionId: string | null;
  code: SyncItemErrorCode;
  message: string;
}

export type SyncSubmissionResult =
  /** Stored now. */
  | { index: number; id: string; status: 'created' }
  /** Already stored, identical: a retry. Nothing was stored twice. */
  | { index: number; id: string; status: 'duplicate' }
  /** Not stored. Sending it again unchanged gives the same result. */
  | { index: number; id: string | null; status: 'rejected'; errors: SyncItemError[] };

export interface SyncSubmissionsResponse {
  /** One result per submitted item, in the same order (`index` = position in the batch). */
  results: SyncSubmissionResult[];
  summary: { created: number; duplicate: number; rejected: number };
}

/**
 * The response, as the phone reads it. Error codes are read as any string, so
 * an older app keeps working when the server learns a new code.
 */
const syncItemErrorSchema = z.object({
  questionId: z.string().nullable(),
  code: z.string(),
  message: z.string(),
});
export const syncSubmissionsResponseSchema = z.object({
  results: z.array(
    z.discriminatedUnion('status', [
      z.object({ index: z.number().int(), id: z.string(), status: z.literal('created') }),
      z.object({ index: z.number().int(), id: z.string(), status: z.literal('duplicate') }),
      z.object({
        index: z.number().int(),
        id: z.string().nullable(),
        status: z.literal('rejected'),
        errors: z.array(syncItemErrorSchema),
      }),
    ]),
  ),
  summary: z.object({
    created: z.number().int(),
    duplicate: z.number().int(),
    rejected: z.number().int(),
  }),
});
export type SyncSubmissionsResponseParsed = z.infer<typeof syncSubmissionsResponseSchema>;
