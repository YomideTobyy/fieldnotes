import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api';
import { proxyRecordingAudio } from './recording-audio';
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
