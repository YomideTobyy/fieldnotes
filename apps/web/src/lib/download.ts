import { z } from 'zod';
import type { ApiClient } from './api';
import { loginPageUrl } from './auth-flow';
import type { SessionStore } from './session-store';
import { english, type T } from '../i18n/translate';

// Downloading an export through the web server: the browser never calls the
// API, so this checks the session, asks the API for the file with the
// session's token, and streams it straight on (never holding the whole file
// in memory).

const loginRedirect = (code: 'expired') =>
  new Response(null, { status: 303, headers: { location: loginPageUrl(code) } });

function plain(status: number, text: string) {
  return new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function proxyExportDownload(
  deps: { api: ApiClient; store: SessionStore; t?: T },
  sessionId: string | undefined,
  projectId: string,
  exportId: string,
): Promise<Response> {
  if (!z.uuid().safeParse(exportId).success || !z.uuid().safeParse(projectId).success) {
    return plain(404, (deps.t ?? english)('downloads.exportNotFound'));
  }
  if (!sessionId) return loginRedirect('expired');
  const token = await deps.store.accessToken(sessionId);
  if (!token) return loginRedirect('expired');
  // The API decides who may download (research leads of the project).
  const user = await deps.api.me(token);
  if (!user || !user.isActive) return loginRedirect('expired');

  const upstream = await deps.api.download(`/projects/${projectId}/exports/${exportId}/download`, token);
  if (upstream.status === 401) return loginRedirect('expired');
  if (!upstream.ok) {
    // 404, 409 (not ready / failed), 410 (expired): pass on the API's message.
    const body = (await upstream.json().catch(() => null)) as { message?: unknown } | null;
    const message = typeof body?.message === 'string' ? body.message : (deps.t ?? english)('downloads.exportRefused');
    return plain(upstream.status >= 500 ? 502 : upstream.status, message);
  }

  const headers = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'text/csv; charset=utf-8',
    // The file holds personal data: never cached by the browser.
    'cache-control': 'no-store',
  });
  for (const name of ['content-disposition', 'content-length']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: 200, headers });
}
