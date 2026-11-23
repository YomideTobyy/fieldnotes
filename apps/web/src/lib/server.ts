import type { PublicUser } from '@fieldnotes/shared';
import { Redis } from 'ioredis';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { createApiClient, type ApiClient } from './api';
import { SESSION_COOKIE, loginPageUrl } from './auth-flow';
import { webEnv } from './env';
import { createSessionStore, type SessionStore } from './session-store';

// The server-side pieces, created once per server process. (Kept on
// globalThis so the dev server's hot reload doesn't open a new Redis
// connection on every change.)

interface Services {
  api: ApiClient;
  store: SessionStore;
}

const holder = globalThis as unknown as { __fieldnotesServices?: Services };

export function services(): Services {
  if (!holder.__fieldnotesServices) {
    const env = webEnv();
    const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: 2 });
    redis.on('error', (error: Error) => console.error(`[web] Redis: ${error.message}`));
    const api = createApiClient(env.apiUrl);
    holder.__fieldnotesServices = { api, store: createSessionStore(redis, api, env.sessionPrefix) };
  }
  return holder.__fieldnotesServices;
}

export interface AdminSession {
  user: PublicUser;
  accessToken: string;
}

/**
 * The signed-in admin, checked with the API on every page (so a deactivated
 * or demoted admin is out at once), or a redirect to the login page.
 *
 * Every page calls this itself: Next.js docs advise against relying on the
 * proxy (or a layout) alone, which can be skipped.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const { api, store } = services();
  const sessionId = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionId) redirect('/login');

  const accessToken = await store.accessToken(sessionId);
  if (!accessToken) redirect(loginPageUrl('expired'));

  const user = await api.me(accessToken);
  if (!user) {
    await store.destroy(sessionId);
    redirect(loginPageUrl('expired'));
  }
  if (user.role !== 'ADMIN' || !user.isActive) {
    await store.destroy(sessionId);
    redirect(loginPageUrl('not_admin'));
  }
  return { user, accessToken };
}

/**
 * GET from the API for a page: the body, or the right page for a problem
 * (login page when the session ended, "not found" for 404).
 */
export async function load<T>(path: string, accessToken: string): Promise<T> {
  const reply = await services().api.send('GET', path, accessToken);
  if (reply.status === 401) redirect(loginPageUrl('expired'));
  if (reply.status === 404 || reply.status === 400) notFound();
  if (reply.status >= 300) throw new Error(`GET ${path} answered ${reply.status}`);
  return reply.body as T;
}
