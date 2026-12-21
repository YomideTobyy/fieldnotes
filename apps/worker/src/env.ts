import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { aiProviderSchema, emailConfig, isProduction, workerProductionProblems, type EmailSettings } from '@fieldnotes/shared';
import { z } from 'zod';

// The worker's settings, checked once at startup (like the API's env.ts).
// A missing or malformed value stops the worker with a clear message, and the
// message never prints the value (the URLs can contain passwords).

/** The repository root: this file is in apps/worker/src (or apps/worker/dist). */
const repoRoot = resolve(import.meta.dirname, '../../..');

export const workerEnvSchema = z.looseObject({
  DATABASE_URL: z
    .string({ error: 'Required (see .env.example)' })
    .refine((value) => {
      try {
        return ['postgres:', 'postgresql:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, 'Must be a postgresql:// URL'),
  /** Namespace for the queues' Redis keys. Must match the API's. Tests use their own. */
  QUEUE_PREFIX: z
    .string()
    .default('bull')
    .refine((value) => /^[A-Za-z0-9_-]{1,64}$/.test(value), 'Letters, digits, "-" and "_" only'),
  /** Folder for finished export files, shared with the API. Relative = from the repository root. */
  EXPORTS_DIR: z
    .string()
    .default('storage/exports')
    .transform((value) => resolve(repoRoot, value)),
  /**
   * Interview recordings, shared with the API (Phase 11b: the worker deletes
   * the files of erased interviews that the API could not). Relative = from
   * the repository root.
   */
  RECORDINGS_DIR: z
    .string()
    .default('storage/recordings')
    .transform((value) => resolve(repoRoot, value)),
  /** Days an export file is kept before it is deleted (it holds personal data). */
  EXPORT_RETENTION_DAYS: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce
      .number({ error: 'Must be a whole number' })
      .int('Must be a whole number')
      .min(1, 'Must be at least 1')
      .max(365, 'Must be at most 365')
      .default(7),
  ),
  /**
   * Which AI service theme analysis uses: openai (default) or anthropic. The
   * key itself is read by that service's SDK: OPENAI_API_KEY or ANTHROPIC_API_KEY.
   */
  AI_PROVIDER: z.preprocess((value) => value || undefined, aiProviderSchema.default('openai')),
  /** The model; empty = the provider's default (gpt-6-luna / claude-opus-5-5). */
  AI_MODEL: z.string().trim().optional(),
  REDIS_URL: z
    .string({ error: 'Required (see .env.example)' })
    .refine((value) => {
      try {
        return ['redis:', 'rediss:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, 'Must be a redis:// (or rediss:// for TLS) URL'),
  /** How many jobs this worker runs at the same time (per queue). */
  WORKER_CONCURRENCY: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce
      .number({ error: 'Must be a whole number' })
      .int('Must be a whole number')
      .min(1, 'Must be at least 1')
      .max(50, 'Must be at most 50')
      .default(2),
  ),
});
export type WorkerEnv = z.output<typeof workerEnvSchema> & {
  /** Email for password recovery (Phase 9); null when no SMTP_ settings are set. */
  email: EmailSettings | null;
};

export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const result = workerEnvSchema.safeParse(raw);
  const production = isProduction(raw) ? workerProductionProblems(raw) : [];
  // Half an email setup is refused everywhere, not only in production.
  const email = emailConfig(raw);
  const emailProblems = email.status === 'invalid' && !isProduction(raw) ? email.problems : [];
  if (!result.success || production.length > 0 || emailProblems.length > 0) {
    const problems = [
      ...(result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))),
      ...production,
      ...emailProblems,
    ].map((p) => `  - ${p.path || '(environment)'}: ${p.message}`);
    throw new Error(
      ['Invalid worker configuration (check your .env file):', ...problems].join('\n'),
    );
  }
  return { ...result.data, email: email.status === 'on' ? email.settings : null };
}

/**
 * Reads the repository's .env (if there is one) into process.env. Variables
 * that are already set, e.g. by CI or a test, keep their values.
 */
export function loadDotEnv(): void {
  const file = join(import.meta.dirname, '../../../.env');
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
