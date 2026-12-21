import { z } from 'zod';

// Request and response shapes for the admin submissions API.

export const SUBMISSIONS_PAGE_DEFAULT = 50;
export const SUBMISSIONS_PAGE_MAX = 200;

const uuid = z.uuid().transform((value) => value.toLowerCase());
const timestamp = z.iso.datetime({
  offset: true,
  error: 'Must be an ISO 8601 timestamp with a time zone',
});

/** GET /submissions query string. All filters are optional and combine with AND. */
export const listSubmissionsQuerySchema = z
  .object({
    formId: uuid.optional(),
    formVersionId: uuid.optional(),
    enumeratorId: uuid.optional(),
    /** Interviews collected at or after this time. */
    collectedFrom: timestamp.optional(),
    /** Interviews collected at or before this time. */
    collectedTo: timestamp.optional(),
    /** nextCursor from the previous page. Opaque: pass it back unchanged. */
    cursor: z.string().max(200).optional(),
    limit: z.coerce
      .number({ error: 'Must be a whole number' })
      .int('Must be a whole number')
      .min(1)
      .max(SUBMISSIONS_PAGE_MAX)
      .default(SUBMISSIONS_PAGE_DEFAULT),
  })
  .refine(
    (q) => !q.collectedFrom || !q.collectedTo || Date.parse(q.collectedFrom) <= Date.parse(q.collectedTo),
    { message: 'collectedFrom must not be after collectedTo', path: ['collectedTo'] },
  );
export type ListSubmissionsQuery = z.output<typeof listSubmissionsQuerySchema>;

/** GET /submissions/export.csv query string. */
export const exportSubmissionsQuerySchema = z.object({
  formId: uuid,
});
export type ExportSubmissionsQuery = z.output<typeof exportSubmissionsQuerySchema>;

/** One submission as the admin API returns it. */
export const submissionViewSchema = z.object({
  id: z.uuid(),
  formId: z.uuid(),
  formTitle: z.string(),
  formVersionId: z.uuid(),
  version: z.number().int().positive(),
  enumeratorId: z.uuid(),
  enumeratorName: z.string(),
  answers: z.record(z.string(), z.unknown()),
  collectedAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  /** Phase 6: the participant it was filled in for (null: none). */
  participant: z.object({ id: z.uuid(), code: z.string() }).nullable().default(null),
});
export type SubmissionView = z.infer<typeof submissionViewSchema>;

export const submissionPageSchema = z.object({
  /** Newest first (by collectedAt, then id). */
  items: z.array(submissionViewSchema),
  /** Pass as ?cursor= to get the next page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type SubmissionPage = z.infer<typeof submissionPageSchema>;
