import { z } from 'zod';
import type { ApiClient } from './api';
import { loginPageUrl } from './auth-flow';
import type { SessionStore } from './session-store';

// Playing an interview recording in the dashboard (Phase 6). The browser never
// calls the API, so this checks the session, asks the API for the audio with
// the session's token, and streams it on. It passes the browser's Range
// header both ways, so the player can jump to any point. The API decides who
// may listen (the project's research leads, and the interviewer).

const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

/** Only "bytes=START-END" forms are passed on; anything else is dropped (the whole file is sent). */
const RANGE = /^bytes=\d*-\d*$/;

export async function proxyRecordingAudio(
  deps: { api: ApiClient; store: SessionStore },
  sessionId: string | undefined,
  projectId: string,
  recordingId: string,
  range: string | null,
): Promise<Response> {
  if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(recordingId).success) {
    return plain(404, 'Recording not found.');
  }
  const expired = new Response(null, { status: 303, headers: { location: loginPageUrl('expired') } });
  if (!sessionId) return expired;
  const token = await deps.store.accessToken(sessionId);
  if (!token) return expired;

  const headers: Record<string, string> = {};
  if (range && RANGE.test(range.trim())) headers.range = range.trim();
  const upstream = await deps.api.download(`/projects/${projectId}/recordings/${recordingId}/audio`, token, headers);
  if (upstream.status === 401) return expired;
  if (!upstream.ok) {
    const body = (await upstream.json().catch(() => null)) as { message?: unknown } | null;
    const message = typeof body?.message === 'string' ? body.message : 'This recording cannot be played.';
    return plain(upstream.status >= 500 ? 502 : upstream.status, message);
  }
  const out = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
    // People's voices: never kept by the browser.
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  for (const name of ['content-length', 'content-range', 'accept-ranges']) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
