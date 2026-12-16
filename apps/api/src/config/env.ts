import { resolve } from 'node:path';
import { aiProviderSchema, apiProductionProblems, emailConfig, isProduction } from '@fieldnotes/shared';
import { z } from 'zod';

// Every environment variable the API reads, checked once at startup.
// A missing or malformed value stops the app with a clear message instead of
// failing later, deep inside a request.

/** Unset or empty -> the default; otherwise a whole number within the range. */
function whole(fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER) {
  return z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce
      .number({ error: 'Must be a whole number' })
      .int('Must be a whole number')
      .min(min, `Must be at least ${min}`)
      .max(max, `Must be at most ${max}`)
      .default(fallback),
  );
}

const origin = z.string().refine((value) => {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}, 'Each origin must look like https://example.org or http://localhost:5173 (no path, no trailing slash)');

/** The repository root: this file is in apps/api/src/config (or apps/api/dist/config). */
const repoRoot = resolve(import.meta.dirname, '../../../..');

const redisUrl = z
  .string({ error: 'Required (see .env.example)' })
  .refine((value) => {
    try {
      return ['redis:', 'rediss:'].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }, 'Must be a redis:// (or rediss:// for TLS) URL');

const queuePrefix = z
  .string()
  .default('bull')
  .refine((value) => /^[A-Za-z0-9_-]{1,64}$/.test(value), 'Letters, digits, "-" and "_" only');

const exportsDir = z
  .string()
  .default('storage/exports')
  .transform((value) => resolve(repoRoot, value));

export const envSchema = z.looseObject({
  DATABASE_URL: z
    .string({ error: 'Required (see .env.example)' })
    .refine((value) => {
      try {
        return ['postgres:', 'postgresql:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, 'Must be a postgresql:// URL. Use only letters, digits, "-" and "_" in the password'),
  JWT_SECRET: z
    .string({ error: 'Required (see .env.example)' })
    .min(32, 'Must be at least 32 characters (see .env.example)'),
  API_PORT: whole(3000, 1, 65535),
  ACCESS_TOKEN_TTL_SECONDS: whole(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: whole(30),

  /**
   * Who may start a new research project. "closed" (the default): only the
   * platform owner, so a server on the internet isn't open to anyone running
   * their own studies on it. "open": anyone with an account. Joining a
   * project with its code works either way.
   */
  /**
   * Who becomes the platform owner. Set: only the account registered with
   * this email (if there is no platform owner yet), so a stranger who signs up
   * first on a new public server gets nothing special. Unset: the very first
   * account (fine on your own computer).
   */
  PLATFORM_OWNER_EMAIL: z
    .string()
    .default('')
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.union([z.literal(''), z.email({ error: 'Must be an email address (or empty)' })])),

  LEAD_SIGNUP: z
    .string()
    .default('closed')
    .transform((value) => value.trim().toLowerCase() || 'closed')
    .pipe(z.enum(['open', 'closed'], { error: 'Must be "open" or "closed"' })),

  /** Comma-separated browser origins allowed to call the API (e.g. the web dashboard). */
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) => value.split(',').map((part) => part.trim()).filter(Boolean))
    .pipe(z.array(origin)),

  /**
   * Behind a reverse proxy, set this so the API sees the real client IP (used
   * for rate limiting): the number of proxies in front of the API (usually 1),
   * or their address/subnet. "true" is refused: it trusts every address in the
   * X-Forwarded-For header, and the client writes the first one, so anyone
   * could pick their own IP and skip the per-IP limits.
   */
  TRUST_PROXY: z
    .string()
    .default('false')
    .refine(
      (value) => value.trim().toLowerCase() !== 'true',
      '"true" would let any client choose its own IP. Use the number of proxies in front of the API (e.g. 1) or their address/subnet',
    )
    .transform((value): false | number | string =>
      value === '' || value === 'false' ? false : /^\d+$/.test(value) ? Number(value) : value,
    ),

  /** The job queue (Redis), where the API adds jobs for the worker. */
  REDIS_URL: redisUrl,
  /** Namespace for the queues' Redis keys. Must match the worker's. Tests use their own. */
  QUEUE_PREFIX: queuePrefix,
  /**
   * Folder for finished export files, shared with the worker (both must point
   * at the same place). A relative path is taken from the repository root.
   */
  EXPORTS_DIR: exportsDir,
  /**
   * Folder for interview recordings (Phase 6), one file per recording, named
   * by its id. A relative path is taken from the repository root. Holds
   * people's voices: keep it private and backed up.
   */
  RECORDINGS_DIR: z
    .string()
    .default('storage/recordings')
    .transform((value) => resolve(repoRoot, value)),

  /**
   * Which AI service the worker uses for AI themes (Phase 10). The API names
   * it in the confirmation a research lead gives, and needs to know whether a
   * key is set (OPENAI_API_KEY or ANTHROPIC_API_KEY), but never uses the key.
   */
  AI_PROVIDER: z.preprocess((value) => value || undefined, aiProviderSchema.default('openai')),

  // Rate limits (per window).
  RATE_LIMIT_WINDOW_MINUTES: whole(15),
  LOGIN_LIMIT_PER_IP: whole(30),
  LOGIN_FAILURES_PER_EMAIL_AND_IP: whole(10),
  LOGIN_FAILURES_PER_EMAIL: whole(50),
  REFRESH_LIMIT_PER_IP: whole(60),
  /** New accounts (POST /auth/register). */
  REGISTER_LIMIT_PER_IP: whole(10),
  /** Joining a project with a code (POST /projects/join), right or wrong code. */
  JOIN_LIMIT_PER_IP: whole(10),
});
export type Env = z.output<typeof envSchema>;

/**
 * Used by ConfigModule at startup. Messages name the variable and the problem,
 * never the value (DATABASE_URL contains the database password).
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  // On a real server (APP_ENV=production) also: no placeholders, passwords
  // set, an owner email, the proxy setting (see production-config.ts).
  const production = isProduction(raw) ? apiProductionProblems(raw) : [];
  // Phase 9: half an email setup is refused everywhere (production includes it already).
  const email = emailConfig(raw);
  const emailProblems = email.status === 'invalid' && !isProduction(raw) ? email.problems : [];
  if (!result.success || production.length > 0 || emailProblems.length > 0) {
    const problems = [
      ...(result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))),
      ...production,
      ...emailProblems,
    ].map((p) => `  - ${p.path || '(environment)'}: ${p.message}`);
    throw new Error(
      ['Invalid environment configuration (check your .env file):', ...problems].join('\n'),
    );
  }
  return result.data;
}
