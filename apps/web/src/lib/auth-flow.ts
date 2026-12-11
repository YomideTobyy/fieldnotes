import { loginSchema, registerSchema } from '@fieldnotes/shared';
import { ApiUnavailableError, type ApiClient } from './api';
import type { SessionStore } from './session-store';

// Signing in and out, as plain functions (the route handlers in app/auth are
// thin wrappers), so they can be tested without running Next.js.

export const SESSION_COOKIE = 'fn_session';
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;

/**
 * httpOnly: page scripts can't read it. sameSite lax: other sites can't send
 * it with their own form posts. secure: HTTPS only (on in production).
 */
export function sessionCookieOptions(secure: boolean) {
  return { httpOnly: true, sameSite: 'lax' as const, secure, path: '/', maxAge: THIRTY_DAYS_S };
}

/** What the login page says for each error code (only these are ever shown). */
export const LOGIN_ERRORS = {
  invalid: 'Wrong email or password.',
  // Creating an account (the sign-up page shows these):
  email_taken: 'An account with this email already exists. Sign in instead.',
  details: 'Check the details: a valid email, your name, and a password of at least 8 characters.',
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
  unavailable: 'The FieldNotes server is not reachable. Please try again shortly.',
  expired: 'Your session has ended. Please sign in again.',
  signed_out: 'You have signed out.',
} as const;
export type LoginError = keyof typeof LOGIN_ERRORS;

export function loginMessage(code: unknown): string | null {
  return typeof code === 'string' && Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code as LoginError] : null;
}

/**
 * Where to go after signing in: only a path on this site. "//evil.example"
 * or "https://evil.example" would send a freshly signed-in admin elsewhere.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  try {
    const url = new URL(value, 'http://placeholder.invalid');
    return url.host === 'placeholder.invalid' ? `${url.pathname}${url.search}` : '/';
  } catch {
    return '/';
  }
}

/**
 * Cross-site request forgery check: a form post must come from a page on
 * this site. Browsers always send Origin with a POST; another site's page
 * would send its own.
 */
export function isSameOrigin(headers: Headers): boolean {
  const origin = headers.get('origin');
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export type LoginOutcome = { ok: true; sessionId: string; next: string } | { ok: false; error: LoginError; next: string };

/**
 * Creates an account (anyone can; the API rate-limits it) and signs it in.
 * The new account belongs to no project yet: the home page offers to create
 * or join one.
 */
export async function signUp(
  form: { email: unknown; password: unknown; name: unknown },
  deps: { api: ApiClient; store: SessionStore; clientIp?: string | null },
): Promise<LoginOutcome> {
  const next = '/';
  const input = registerSchema.safeParse({ email: form.email, password: form.password, name: form.name });
  if (!input.success) return { ok: false, error: 'details', next };
  let auth;
  try {
    auth = await deps.api.register(input.data, deps.clientIp);
  } catch (error) {
    if (error instanceof ApiUnavailableError) return { ok: false, error: 'unavailable', next };
    throw error;
  }
  if (auth === 'email_taken' || auth === 'rate_limited') return { ok: false, error: auth, next };
  if (auth === 'invalid') return { ok: false, error: 'details', next };
  return { ok: true, sessionId: await deps.store.create(auth), next };
}

export async function signIn(
  form: { email: unknown; password: unknown; next: unknown },
  deps: { api: ApiClient; store: SessionStore; clientIp?: string | null },
): Promise<LoginOutcome> {
  const next = safeNextPath(form.next);
  const input = loginSchema.safeParse({ email: form.email, password: form.password });
  if (!input.success) return { ok: false, error: 'invalid', next };

  let auth;
  try {
    auth = await deps.api.login(input.data.email, input.data.password, deps.clientIp);
  } catch (error) {
    if (error instanceof ApiUnavailableError) return { ok: false, error: 'unavailable', next };
    throw error;
  }
  if (auth === 'rate_limited') return { ok: false, error: 'rate_limited', next };
  if (!auth) return { ok: false, error: 'invalid', next };
  return { ok: true, sessionId: await deps.store.create(auth), next };
}

/** The login page's address for an outcome (the error code and where to go next). */
export function loginPageUrl(error: LoginError, next = '/'): string {
  const params = new URLSearchParams({ error });
  if (next !== '/') params.set('next', next);
  return `/login?${params}`;
}
