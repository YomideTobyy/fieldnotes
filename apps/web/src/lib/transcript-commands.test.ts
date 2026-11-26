import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { saveTranscript } from './transcript-commands';

const projectId = randomUUID();
const interviewId = randomUUID();

function fakeApi(reply: ApiReply) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const api = {
    send: async (method: string, path: string, _token: string, body?: unknown) => {
      sent.push({ method, path, body });
      return reply;
    },
  } as unknown as ApiClient;
  return { api, sent };
}

describe('saving a transcript', () => {
  it('sends the text and the version it started from', async () => {
    const transcript = { text: 'Hello', updatedBy: { id: randomUUID(), name: 'Lead' }, updatedAt: '2026-11-26T10:00:00.000Z' };
    const { api, sent } = fakeApi({ status: 200, body: { transcript } });
    const result = await saveTranscript(api, 't', { projectId, interviewId, text: 'Hello', baseUpdatedAt: '2026-11-26T09:00:00.000Z' });
    expect(sent).toEqual([
      { method: 'PUT', path: `/projects/${projectId}/interviews/${interviewId}/transcript`, body: { text: 'Hello', baseUpdatedAt: '2026-11-26T09:00:00.000Z' } },
    ]);
    expect(result).toEqual({ ok: true, transcript });
  });

  it('a first save starts from no version; made-up ids and odd values never reach the API', async () => {
    const { api, sent } = fakeApi({ status: 200, body: { transcript: null } });
    await saveTranscript(api, 't', { projectId, interviewId, text: 'Hi', baseUpdatedAt: '' });
    expect(sent[0]!.body).toEqual({ text: 'Hi', baseUpdatedAt: null });
    expect((await saveTranscript(api, 't', { projectId: '../x', interviewId, text: 'Hi', baseUpdatedAt: null })).ok).toBe(false);
    expect((await saveTranscript(api, 't', { projectId, interviewId, text: 'Hi', baseUpdatedAt: 'yesterday' })).ok).toBe(false);
    expect((await saveTranscript(api, 't', { projectId, interviewId, text: 'x'.repeat(500_001), baseUpdatedAt: null })).ok).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("passes on the API's refusal (someone saved a newer version)", async () => {
    const { api } = fakeApi({ status: 409, body: { message: 'Taiwo saved this transcript at 2026-11-26 10:00 UTC, after you opened it.' } });
    expect(await saveTranscript(api, 't', { projectId, interviewId, text: 'Mine', baseUpdatedAt: null })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/after you opened it/),
    });
  });
});
