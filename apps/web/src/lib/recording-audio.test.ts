import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api';
import { proxyInterviewZip, proxyRecordingAudio, proxyTranscriptText } from './recording-audio';
import type { SessionStore } from './session-store';

const projectId = randomUUID();
const recordingId = randomUUID();

function deps(upstream: Response, token: string | null = 'tok') {
  const asked: { path: string; headers: Record<string, string> | undefined }[] = [];
  const api = {
    download: async (path: string, _token: string, headers?: Record<string, string>) => {
      asked.push({ path, headers });
      return upstream;
    },
  } as unknown as ApiClient;
  const store = { accessToken: async () => token } as unknown as SessionStore;
  return { d: { api, store }, asked };
}

describe('playing a recording through the web server', () => {
  it('passes a Range request through, and the partial answer back, never cached', async () => {
    const upstream = new Response('fake-', {
      status: 206,
      headers: { 'content-type': 'audio/mp4', 'content-range': 'bytes 0-4/40', 'content-length': '5', 'x-secret': 'no' },
    });
    const { d, asked } = deps(upstream);
    const res = await proxyRecordingAudio(d, 'session', projectId, recordingId, 'bytes=0-4');
    expect(asked).toEqual([{ path: `/projects/${projectId}/recordings/${recordingId}/audio`, headers: { range: 'bytes=0-4' } }]);
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-4/40');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-secret')).toBeNull();
    expect(await res.text()).toBe('fake-');
  });

  it('drops a strange Range header; refuses made-up ids and missing sessions without asking the API', async () => {
    const { d, asked } = deps(new Response('x', { status: 200 }));
    await proxyRecordingAudio(d, 'session', projectId, recordingId, 'bytes=0-4, 9-10\r\nX-Evil: 1');
    expect(asked[0]!.headers).toEqual({});
    const none = deps(new Response('x'));
    expect((await proxyRecordingAudio(none.d, 'session', '../etc', recordingId, null)).status).toBe(404);
    expect((await proxyRecordingAudio(none.d, undefined, projectId, recordingId, null)).status).toBe(303);
    expect(none.asked).toEqual([]);
  });

  it("passes on the API's refusal (not found, not uploaded yet)", async () => {
    const gone = deps(new Response(JSON.stringify({ message: 'This recording has not been uploaded from the phone yet.' }), { status: 410 }));
    const res = await proxyRecordingAudio(gone.d, 'session', projectId, recordingId, null);
    expect(res.status).toBe(410);
    expect(await res.text()).toMatch(/not been uploaded/);
  });
});

describe('downloading recordings through the web server', () => {
  it('one recording: saved under its plain name; a name that could break the header is ignored', async () => {
    const ok = deps(new Response('voice', { status: 200, headers: { 'content-type': 'audio/mp4' } }));
    const res = await proxyRecordingAudio(ok.d, 'session', projectId, recordingId, null, 'DW-001_2026-11-26_interview-1_Q1_take-1.m4a');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="DW-001_2026-11-26_interview-1_Q1_take-1.m4a"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const bad = deps(new Response('voice', { status: 200 }));
    const res2 = await proxyRecordingAudio(bad.d, 'session', projectId, recordingId, null, 'x"\r\nSet-Cookie: a=b');
    expect(res2.headers.get('content-disposition')).toBeNull();
    expect(res2.headers.get('set-cookie')).toBeNull();
  });

  it("an interview's zip: the API's name is kept; refusals and made-up ids as for playing", async () => {
    const interviewId = randomUUID();
    const zip = deps(
      new Response('PK', { status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="DW-001_2026-11-26_interview-1_recordings.zip"' } }),
    );
    const res = await proxyInterviewZip(zip.d, 'session', projectId, interviewId);
    expect(zip.asked[0]!.path).toBe(`/projects/${projectId}/interviews/${interviewId}/recordings.zip`);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="DW-001_2026-11-26_interview-1_recordings.zip"');
    const gone = deps(new Response(JSON.stringify({ message: 'No recording of this interview has been uploaded from the phone yet.' }), { status: 410 }));
    expect((await proxyInterviewZip(gone.d, 'session', projectId, interviewId)).status).toBe(410);
    const none = deps(new Response('x'));
    expect((await proxyInterviewZip(none.d, 'session', projectId, 'nope')).status).toBe(404);
    expect((await proxyInterviewZip(none.d, undefined, projectId, interviewId)).status).toBe(303);
    expect(none.asked).toEqual([]);
  });
});

describe('downloading a transcript through the web server', () => {
  it("keeps the API's file name; never cached", async () => {
    const interviewId = randomUUID();
    const file = deps(new Response('﻿Hello', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="DW-001_2026-11-26_interview-1_transcript.txt"' } }));
    const res = await proxyTranscriptText(file.d, 'session', projectId, interviewId);
    expect(file.asked[0]!.path).toBe(`/projects/${projectId}/interviews/${interviewId}/transcript.txt`);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="DW-001_2026-11-26_interview-1_transcript.txt"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await proxyTranscriptText(file.d, 'session', 'x', interviewId)).status).toBe(404);
  });
});
