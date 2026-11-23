import { z } from 'zod';

// Exports built in the background by the worker (Phase 3b).

/**
 * QUEUED: waiting for a worker (also between retries).
 * RUNNING: a worker is building the file.
 * SUCCEEDED: ready to download until `expiresAt`.
 * FAILED: gave up; `error` says why. Request a new export to try again.
 * EXPIRED: the file was deleted after its retention period.
 */
export const exportStatusSchema = z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED']);
export type ExportStatus = z.infer<typeof exportStatusSchema>;

export const exportViewSchema = z.strictObject({
  id: z.uuid(),
  formId: z.uuid(),
  formTitle: z.string(),
  status: exportStatusSchema,
  requestedBy: z.strictObject({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  /** The file holds exactly the submissions the server had received at this moment. */
  snapshotAt: z.iso.datetime().nullable(),
  /** Tries so far (a failed try is retried automatically). */
  attempts: z.int().min(0),
  rowCount: z.int().min(0).nullable(),
  byteSize: z.int().min(0).nullable(),
  /** The name the download is saved under. */
  fileName: z.string(),
  error: z.string().nullable(),
  /** After this moment the file is deleted (status EXPIRED). */
  expiresAt: z.iso.datetime().nullable(),
});
export type ExportView = z.infer<typeof exportViewSchema>;

export const listExportsQuerySchema = z.strictObject({
  formId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListExportsQuery = z.infer<typeof listExportsQuerySchema>;
