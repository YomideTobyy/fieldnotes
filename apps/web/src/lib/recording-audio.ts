import { DOWNLOAD_NAME_PATTERN } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { loginPageUrl } from './auth-flow';
import type { SessionStore } from './session-store';
import { english, type T } from '../i18n/translate';

// Interview recordings in the dashboard (Phase 6): playing one, downloading
// one, or downloading all of an interview's as a zip. The browser never calls
// the API, so this checks the session, asks the API with the session's token,
// and streams the answer on. For playing, it passes the browser's Range header
// both ways, so the player can jump to any point. The API decides who may
// listen (the project's research leads, and the interviewer).

type Deps = { api: ApiClient; store: SessionStore; t?: T };

const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

/** Only "bytes=START-END" forms are passed on; anything else is dropped (the whole file is sent). */
const RANGE = /^bytes=\d*-\d*$/;

async function proxy(
  deps: Deps,
  sessionId: string | undefined,
  apiPath: string,
  options: { range?: string | null; downloadName?: string | null; refusal: string; passOn: string[] },
): Promise<Response> {
  const expired = new Response(null, { status: 303, headers: { location: loginPageUrl('expired') } });
  if (!sessionId) return expired;
  const token = await deps.store.accessToken(sessionId);
  if (!token) return expired;

  const headers: Record<string, string> = {};
  if (options.range && RANGE.test(options.range.trim())) headers.range = options.range.trim();
  const upstream = await deps.api.download(apiPath, token, headers);
  if (upstream.status === 401) return expired;
  if (!upstream.ok) {
    const body = (await upstream.json().catch(() => null)) as { message?: unknown } | null;
    const message = typeof body?.message === 'string' ? body.message : options.refusal;
    return plain(upstream.status >= 500 ? 502 : upstream.status, message);
  }
  const out = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
    // People's voices: never kept by the browser.
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  for (const name of options.passOn) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  // A download name only if it is a plain one (it ends up in a header).
  if (options.downloadName && DOWNLOAD_NAME_PATTERN.test(options.downloadName)) {
    out.set('content-disposition', `attachment; filename="${options.downloadName}"`);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

const isId = (value: string) => z.uuid().safeParse(value).success;

/** One recording: played (with Range), or downloaded under `downloadName`. */
export async function proxyRecordingAudio(
  deps: Deps,
  sessionId: string | undefined,
  projectId: string,
  recordingId: string,
  range: string | null,
  downloadName: string | null = null,
): Promise<Response> {
  if (!isId(projectId) || !isId(recordingId)) return plain(404, (deps.t ?? english)('downloads.recordingNotFound'));
  return proxy(deps, sessionId, `/projects/${projectId}/recordings/${recordingId}/audio`, {
    range,
    downloadName,
    refusal: (deps.t ?? english)('downloads.recordingRefused'),
    passOn: ['content-length', 'content-range', 'accept-ranges'],
  });
}

/** Every recording of an interview, in a zip named by the API ("DW-001_..._recordings.zip"). */
export async function proxyInterviewZip(
  deps: Deps,
  sessionId: string | undefined,
  projectId: string,
  interviewId: string,
): Promise<Response> {
  if (!isId(projectId) || !isId(interviewId)) return plain(404, (deps.t ?? english)('downloads.interviewNotFound'));
  return proxy(deps, sessionId, `/projects/${projectId}/interviews/${interviewId}/recordings.zip`, {
    refusal: (deps.t ?? english)('downloads.recordingsRefused'),
    passOn: ['content-disposition'],
  });
}

/** An interview's transcript as a .txt file, named by the API ("DW-001_..._transcript.txt"). */
export async function proxyTranscriptText(
  deps: Deps,
  sessionId: string | undefined,
  projectId: string,
  interviewId: string,
): Promise<Response> {
  if (!isId(projectId) || !isId(interviewId)) return plain(404, (deps.t ?? english)('downloads.interviewNotFound'));
  return proxy(deps, sessionId, `/projects/${projectId}/interviews/${interviewId}/transcript.txt`, {
    refusal: (deps.t ?? english)('downloads.transcriptRefused'),
    passOn: ['content-disposition'],
  });
}
