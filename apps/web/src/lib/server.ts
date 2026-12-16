import type { MeResponse, ProjectDetail } from '@fieldnotes/shared';
import { Redis } from 'ioredis';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { createApiClient, type ApiClient } from './api';
import { clientAddress } from './client-address';
import { SESSION_COOKIE, loginPageUrl } from './auth-flow';
import { webEnv } from './env';
import { createSessionStore, type SessionStore } from './session-store';
import { cache } from 'react';
import { z } from 'zod';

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

export interface UserSession {
  user: MeResponse;
  accessToken: string;
}

export interface ProjectSession extends UserSession {
  /** The project in the URL, as the API shows it to this user (with their role). */
  project: ProjectDetail;
}

/**
 * The signed-in account, checked with the API on every page (so a
 * deactivated account is out at once), or a redirect to the login page.
 * What the account may see is decided per project (requireProject).
 *
 * Every page calls this itself: Next.js docs advise against relying on the
 * proxy (or a layout) alone, which can be skipped.
 */
export async function requireUser(): Promise<UserSession> {
  const result = await session();
  if (result === 'none') redirect('/login');
  if (result === 'ended') redirect(loginPageUrl('expired'));
  return result;
}

/**
 * Who is signed in, without sending anyone to the login page: for choosing
 * the language and the look of a page, never for deciding what it may show.
 */
export async function currentUser(): Promise<MeResponse | null> {
  try {
    const result = await session();
    return typeof result === 'string' ? null : result.user;
  } catch {
    return null; // Redis or the API is down: the page itself says so
  }
}

/** Asks the API once per request, however many parts of the page need it. */
const session = cache(async (): Promise<UserSession | 'none' | 'ended'> => {
  const { api, store } = services();
  const sessionId = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionId) return 'none';

  const accessToken = await store.accessToken(sessionId, clientAddress(await headers()));
  if (!accessToken) return 'ended';

  const user = await api.me(accessToken);
  if (!user?.isActive) {
    await store.destroy(sessionId);
    return 'ended';
  }
  return { user, accessToken };
});

/** @deprecated The old name: every account may sign in now. Use requireUser. */
export const requireAdmin = requireUser;

/**
 * A page inside a project: the signed-in account must be a member. The API
 * answers 404 to non-members (and for projects that don't exist), so this
 * shows "not found" either way, revealing nothing.
 */
export async function requireProject(projectId: string): Promise<ProjectSession> {
  const session = await requireUser();
  if (!z.uuid().safeParse(projectId).success) notFound();
  const project = await load<ProjectDetail>(`/projects/${projectId.toLowerCase()}`, session.accessToken);
  return { ...session, project };
}

/**
 * A research-lead page of a project. A field worker of the project is sent to
 * the part they can use (their own submissions); the API refuses them anyway.
 */
export async function requireLead(projectId: string): Promise<ProjectSession> {
  const session = await requireProject(projectId);
  if (session.project.role !== 'OWNER') redirect(`/projects/${session.project.id}/submissions`);
  return session;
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
