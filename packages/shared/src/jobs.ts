import { z } from 'zod';

// Background jobs: the contract between the API (which adds jobs to a queue)
// and the worker (which takes them off and runs them). Both import these, so
// a job's name and the shape of its data cannot drift apart.

/** Queue names. Each queue is a separate line of jobs in Redis. */
export const QUEUES = {
  /** Small housekeeping jobs, and `ping` to check the worker is alive. */
  system: 'system',
  /** Building export files. */
  exports: 'exports',
  /** AI theme analysis. */
  analysis: 'analysis',
  /** Password recovery emails (Phase 9). */
  email: 'email',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/**
 * How jobs are retried and how long finished ones are kept, used by whoever
 * adds a job. (Shaped like BullMQ's job options; kept here as plain data so
 * this package does not depend on BullMQ.)
 */
export const DEFAULT_JOB_OPTIONS = {
  /** A failing job is tried up to 3 times in total... */
  attempts: 3,
  /** ...waiting 5 s, then 10 s, before the retries (doubling each time). */
  backoff: { type: 'exponential', delay: 5_000 },
  /** Finished jobs are deleted after a day (or beyond the newest 1,000). */
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  /** Failed jobs are kept for 7 days, so their errors can be investigated. */
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

// --- system/ping ------------------------------------------------------------

export const PING_JOB = 'ping';

export const pingJobSchema = z.strictObject({
  message: z.string().trim().min(1).max(200),
});
export type PingJob = z.infer<typeof pingJobSchema>;

export const pingResultSchema = z.strictObject({
  reply: z.string(),
  /** When the worker ran the job (ISO 8601). */
  handledAt: z.iso.datetime(),
});
export type PingResult = z.infer<typeof pingResultSchema>;

// --- system/expire-exports ---------------------------------------------------

/** Deletes export files past their expiry. The worker schedules it itself, hourly. */
export const EXPIRE_EXPORTS_JOB = 'expire-exports';
export const expireExportsJobSchema = z.strictObject({});

// --- system/delete-files (Phase 11b) -----------------------------------------

/**
 * Deletes the audio files of erased interviews that are still on disk (listed
 * in FileToDelete). The API deletes them at once; it adds this job when that
 * fails, and the worker also runs it every hour. Fails (and is retried) while
 * a file can't be deleted.
 */
export const DELETE_FILES_JOB = 'delete-files';
export const deleteFilesJobSchema = z.strictObject({});
export const DELETE_FILES_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  /** 1 min, 2, 4, 8... about a day in all, then the hourly run carries on. */
  attempts: 11,
  backoff: { type: 'exponential', delay: 60_000 },
} as const;

// --- exports/csv-export ------------------------------------------------------

/**
 * Builds the CSV file for one Export row. The job id is the export id, so
 * adding the same export twice queues it only once.
 */
export const CSV_EXPORT_JOB = 'csv-export';
export const csvExportJobSchema = z.strictObject({
  exportId: z.uuid(),
});
export type CsvExportJob = z.infer<typeof csvExportJobSchema>;

// --- analysis/theme-analysis -------------------------------------------------

/** Runs one AI theme analysis. The job id is the analysis id (queued once). */
export const THEME_ANALYSIS_JOB = 'theme-analysis';
export const themeAnalysisJobSchema = z.strictObject({
  analysisId: z.uuid(),
});
export type ThemeAnalysisJob = z.infer<typeof themeAnalysisJobSchema>;

// --- email (Phase 9) -----------------------------------------------------------

/**
 * Emails for password recovery. The job data is only an account id: the
 * worker reads the address from the database, and makes the reset token
 * itself, so no address and no token ever wait in Redis.
 */
export const PASSWORD_RESET_EMAIL_JOB = 'password-reset-email';
export const passwordResetEmailJobSchema = z.strictObject({
  userId: z.uuid(),
  /** Phase 9g: the platform owner who pressed "Send reset email" (absent: the person asked, "Forgot password?"). */
  requestedById: z.uuid().optional(),
});
export type PasswordResetEmailJob = z.infer<typeof passwordResetEmailJobSchema>;

/** The platform owner's "Send test email": sent to their own address. */
export const TEST_EMAIL_JOB = 'test-email';
export const testEmailJobSchema = z.strictObject({ userId: z.uuid() });
export type TestEmailJob = z.infer<typeof testEmailJobSchema>;

/**
 * Phase 10: the emails of an email change. The job names the change only (the
 * addresses are read from the database, the link's token is made in the
 * worker), and each email is its own job, so a retry never repeats another.
 *   link:    "someone asked to change the address" to the OLD address, then
 *            the confirmation link to the NEW one;
 *   changed: "the address was changed", with the undo link, to the OLD address;
 *   locked:  "the change was locked", to the OLD address;
 *   undone:  "the change was undone", to the address that was NEW.
 */
export const EMAIL_CHANGE_JOB = 'email-change';
export const emailChangeJobSchema = z.strictObject({
  changeId: z.uuid(),
  email: z.enum(['link', 'changed', 'locked', 'undone']),
});
export type EmailChangeJob = z.infer<typeof emailChangeJobSchema>;

/** Email jobs: retried twice; finished ones are not kept. */
export const EMAIL_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  removeOnFail: { age: 24 * 60 * 60 },
} as const;

/**
 * The email with the undo link matters more than most: it is the only way back
 * for someone whose account was taken. Tried for about 4 hours.
 */
export const UNDO_EMAIL_JOB_OPTIONS = {
  ...EMAIL_JOB_OPTIONS,
  attempts: 10,
  backoff: { type: 'exponential', delay: 30_000 },
} as const;
