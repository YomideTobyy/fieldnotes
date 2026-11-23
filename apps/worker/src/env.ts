import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

// The worker's settings, checked once at startup (like the API's env.ts).
// A missing or malformed value stops the worker with a clear message, and the
// message never prints the value (REDIS_URL can contain a password).

export const workerEnvSchema = z.looseObject({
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
export type WorkerEnv = z.output<typeof workerEnvSchema>;

export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const result = workerEnvSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  - ${issue.path.map(String).join('.') || '(environment)'}: ${issue.message}`,
    );
    throw new Error(
      ['Invalid worker configuration (check your .env file):', ...problems].join('\n'),
    );
  }
  return result.data;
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
