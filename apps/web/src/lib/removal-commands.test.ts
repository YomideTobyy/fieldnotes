import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { eraseItem, restoreItem, voidItem } from './removal-commands';

const projectId = randomUUID();
const id = randomUUID();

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

const done = { status: 200, body: { kind: 'SURVEY', id } };

describe('voiding, restoring and erasing (Phase 11b)', () => {
  it('voiding sends the trimmed reason to the right address', async () => {
    const { api, sent } = fakeApi(done);
    const result = await voidItem(api, 't', { projectId, kind: 'SURVEY', id, reason: '  Test data  ' });
    expect(sent).toEqual([{ method: 'POST', path: `/projects/${projectId}/submissions/${id}/void`, body: { reason: 'Test data' } }]);
    expect(result).toEqual({ ok: true, result: done.body });
    await voidItem(api, 't', { projectId, kind: 'INTERVIEW', id, reason: 'Duplicate' });
    expect(sent[1]!.path).toBe(`/projects/${projectId}/interviews/${id}/void`);
  });

  it('a missing, too long or odd reason, or a made-up id or kind, never reaches the API', async () => {
    const { api, sent } = fakeApi(done);
    for (const reason of ['', '   ', 'x'.repeat(201), 'line\u0000break', 42]) {
      expect((await voidItem(api, 't', { projectId, kind: 'SURVEY', id, reason })).ok).toBe(false);
    }
    expect((await voidItem(api, 't', { projectId: '../x', kind: 'SURVEY', id, reason: 'Test' })).ok).toBe(false);
    expect((await voidItem(api, 't', { projectId, kind: 'USERS', id, reason: 'Test' })).ok).toBe(false);
    expect((await restoreItem(api, 't', { projectId, kind: 'SURVEY', id: 'abc' })).ok).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('restoring sends nothing but the address', async () => {
    const { api, sent } = fakeApi(done);
    await restoreItem(api, 't', { projectId, kind: 'INTERVIEW', id });
    expect(sent).toEqual([{ method: 'POST', path: `/projects/${projectId}/interviews/${id}/restore`, body: {} }]);
  });

  it('erasing needs the typed code and the password, and passes on what the API says', async () => {
    const { api, sent } = fakeApi(done);
    expect((await eraseItem(api, 't', { projectId, kind: 'SURVEY', id, confirmCode: '', password: 'pw' })).ok).toBe(false);
    expect((await eraseItem(api, 't', { projectId, kind: 'SURVEY', id, confirmCode: 'DW-001', password: '' })).ok).toBe(false);
    expect(sent).toHaveLength(0);
    await eraseItem(api, 't', { projectId, kind: 'SURVEY', id, confirmCode: 'DW-001', password: 'pw' });
    expect(sent).toEqual([{ method: 'POST', path: `/projects/${projectId}/submissions/${id}/erase`, body: { confirmCode: 'DW-001', password: 'pw' } }]);

    const wrong = fakeApi({ status: 400, body: { message: 'Validation failed', issues: [{ path: 'password', message: 'That password is not right.' }] } });
    expect(await eraseItem(wrong.api, 't', { projectId, kind: 'SURVEY', id, confirmCode: 'DW-001', password: 'no' })).toMatchObject({
      ok: false,
      issues: [{ path: 'password', message: 'That password is not right.' }],
    });
    const ended = fakeApi({ status: 401, body: {} });
    expect(await restoreItem(ended.api, 't', { projectId, kind: 'SURVEY', id })).toEqual({ ok: false, sessionEnded: true });
  });
});
