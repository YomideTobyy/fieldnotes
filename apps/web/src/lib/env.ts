import { isProduction, webProductionProblems } from '@fieldnotes/shared';
import { z } from 'zod';

// The web server's settings, read on the server only (none of these ever
// reach the browser). next.config.ts loads the repository's .env first.

const url = (protocols: string[], message: string) =>
  z.string().refine((value) => {
    try {
      return protocols.includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }, message);

export const webEnvSchema = z.looseObject({
  /** Where the API is, as seen from this server. Default: this machine, API_PORT. */
  API_URL: url(['http:', 'https:'], 'Must be an http:// or https:// URL').optional(),
  API_PORT: z.string().optional(),
  /** The API's public address, shown on the Team page for the app's "Server address" box (optional). */
  PUBLIC_API_URL: url(['http:', 'https:'], 'Must be an http:// or https:// URL').optional(),
  /**
   * The dashboard's own public address (Phase 9), for password reset links,
   * e.g. https://fieldnotes.example.org. Required in production. Without it
   * (development) the address the browser used is taken.
   */
  PUBLIC_WEB_URL: url(['http:', 'https:'], 'Must be an http:// or https:// URL').optional(),
  /** Sessions are kept in Redis (see session.ts). */
  REDIS_URL: url(['redis:', 'rediss:'], 'Must be a redis:// (or rediss:// for TLS) URL'),
  /** Namespace for the session keys in Redis. Tests use their own. */
  WEB_SESSION_PREFIX: z
    .string()
    .default('fieldnotes:web-session')
    .refine((value) => /^[A-Za-z0-9:_-]{1,64}$/.test(value), 'Letters, digits, ":", "-" and "_" only'),
  /**
   * Send the session cookie only over HTTPS. Default: on in production. Turn
   * off (false) only for a production build served over plain HTTP on a
   * trusted network.
   */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
});

export interface WebEnv {
  apiUrl: string;
  publicApiUrl: string | null;
  publicWebUrl: string | null;
  redisUrl: string;
  sessionPrefix: string;
  cookieSecure: boolean;
}

let cached: WebEnv | undefined;

/** The validated settings. Messages name the variable, never its value. */
export function webEnv(raw: Record<string, unknown> = process.env): WebEnv {
  if (cached && raw === process.env) return cached;
  const result = webEnvSchema.safeParse(raw);
  const production = isProduction(raw) ? webProductionProblems(raw) : [];
  if (!result.success || production.length > 0) {
    const problems = [
      ...(result.success ? [] : result.error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }))),
      ...production,
    ].map((p) => `  - ${p.path || '(environment)'}: ${p.message}`);
    throw new Error(['Invalid web configuration (check your .env file):', ...problems].join('\n'));
  }
  const env = result.data!;
  const parsed: WebEnv = {
    apiUrl: (env.API_URL ?? `http://127.0.0.1:${env.API_PORT || 3000}`).replace(/\/+$/, ''),
    redisUrl: env.REDIS_URL,
    publicApiUrl: env.PUBLIC_API_URL ? env.PUBLIC_API_URL.replace(/\/+$/, '') : null,
    publicWebUrl: env.PUBLIC_WEB_URL ? env.PUBLIC_WEB_URL.replace(/\/+$/, '') : null,
    sessionPrefix: env.WEB_SESSION_PREFIX,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
  };
  if (raw === process.env) cached = parsed;
  return parsed;
}
