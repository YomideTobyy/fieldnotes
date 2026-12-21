import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApiClient, OfflineError, ServerError, type SendFile } from './client';

// Sending an audio file: what counts as "the server has it". After that the
// phone deletes its copy one day, so only the server's own answer will do.

const id = randomUUID();
const upload = (answer: Awaited<ReturnType<SendFile>> | Error) => {
  const send: SendFile = async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return createApiClient('http://server.test', fetch, 1000, send).uploadRecording('token', { id, uri: 'file:///a.m4a', mimeType: 'audio/mp4' });
};

describe('uploading a recording', () => {
  it("is done only when FieldNotes says it has this very recording", async () => {
    expect(await upload({ status: 200, body: JSON.stringify({ id, uploaded: true }) })).toBe('uploaded');
    for (const body of ['<html>Sign in to the Wi-Fi</html>', '', '{}', JSON.stringify({ id: randomUUID(), uploaded: true }), JSON.stringify({ id, uploaded: false })]) {
      await expect(upload({ status: 200, body })).rejects.toThrow(OfflineError);
    }
  });

  it('is tried again later when it took too long, or the server is busy or gone', async () => {
    for (const status of [408, 500, 502, 504]) await expect(upload({ status, body: '' })).rejects.toThrow(OfflineError);
    await expect(upload(new Error('stalled'))).rejects.toThrow(OfflineError);
    await expect(upload({ status: 429, body: '{"message":"Too many"}' })).rejects.toThrow(ServerError);
  });

  it('is given up when the server refuses this file, or the phone lost it', async () => {
    for (const status of [404, 413, 415, 422]) expect(await upload({ status, body: '' })).toBe('rejected');
    expect(await upload(null)).toBe('gone');
    expect(await upload({ status: 401, body: '' })).toBeNull();
  });
});

describe('asking which sent work was removed on the server (Phase 11b)', () => {
  const ask = (status: number, body: unknown = {}) =>
    createApiClient('http://server.test', (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch, 1000).removedItems('token');

  it('reads the lists, and an older server (404) means nothing was removed', async () => {
    const voided = [randomUUID()];
    expect(await ask(200, { voided, erased: [] })).toEqual({ voided, erased: [] });
    expect(await ask(404)).toEqual({ voided: [], erased: [] });
    expect(await ask(401)).toBeNull();
    await expect(ask(403, { message: 'No.' })).rejects.toThrow(ServerError);
    // A busy or broken server: tried again at the next send.
    await expect(ask(500, { message: 'broken' })).rejects.toThrow(OfflineError);
  });
});
