import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import {
  createProject,
  joinProject,
  removeMember,
  replaceJoinCode,
  setMemberRole,
  setParticipantPrefix,
  turnOffJoinCode,
  updateProject,
} from './project-commands';

function fakeApi(reply: ApiReply) {
  const calls: unknown[][] = [];
  const api = {
    send: async (method: string, path: string, _token: string, body?: unknown) => {
      calls.push(body === undefined ? [method, path] : [method, path, body]);
      return reply;
    },
  } as unknown as ApiClient;
  return { api, calls };
}

const projectId = randomUUID();
const userId = randomUUID();

describe('project commands', () => {
  it('create: trims, leaves out an empty description, returns the new id', async () => {
    const { api, calls } = fakeApi({ status: 201, body: { id: projectId } });
    expect(await createProject(api, 't', { name: '  Water study ', description: '  ' })).toEqual({ ok: true, projectId });
    expect(calls).toEqual([['POST', '/projects', { name: 'Water study' }]]);
    const bad = fakeApi({ status: 201, body: {} });
    expect(await createProject(bad.api, 't', { name: '', description: null })).toMatchObject({ ok: false, issues: [{ path: 'name' }] });
    expect(bad.calls).toEqual([]);
  });

  it('passes on a refusal (e.g. starting projects is off on this server)', async () => {
    const { api } = fakeApi({ status: 403, body: { message: 'Starting new projects is turned off on this server.' } });
    expect(await createProject(api, 't', { name: 'X', description: '' })).toMatchObject({
      ok: false,
      message: 'Starting new projects is turned off on this server.',
    });
  });

  it('rename, join code, members: the right routes; an empty description clears it', async () => {
    const ok = (status: number) => fakeApi({ status, body: {} });
    const rename = ok(200);
    await updateProject(rename.api, 't', projectId, { name: 'New', description: '' });
    expect(rename.calls).toEqual([['PATCH', `/projects/${projectId}`, { name: 'New', description: null }]]);
    const code = ok(200);
    await replaceJoinCode(code.api, 't', projectId);
    expect(code.calls).toEqual([['POST', `/projects/${projectId}/join-code`]]);
    const off = ok(204);
    expect(await turnOffJoinCode(off.api, 't', projectId)).toEqual({ ok: true });
    expect(off.calls).toEqual([['DELETE', `/projects/${projectId}/join-code`]]);
    const role = ok(200);
    await setMemberRole(role.api, 't', projectId, userId, 'OWNER');
    expect(role.calls).toEqual([['PATCH', `/projects/${projectId}/members/${userId}`, { role: 'OWNER' }]]);
    const remove = ok(200);
    expect(await removeMember(remove.api, 't', projectId, userId)).toEqual({ ok: true });
    expect(remove.calls).toEqual([['DELETE', `/projects/${projectId}/members/${userId}`]]);
  });

  it('joining sends the code normalized and returns the project', async () => {
    const project = { id: projectId, name: 'P', description: null, createdAt: new Date().toISOString(), role: 'COLLECTOR' };
    const { api, calls } = fakeApi({ status: 200, body: project });
    expect(await joinProject(api, 't', ' k7mp-q2xr ')).toEqual({ ok: true, project });
    expect(calls).toEqual([['POST', '/projects/join', { code: 'K7MPQ2XR' }]]);
    const none = fakeApi({ status: 404, body: { message: "That code doesn't match any project." } });
    expect(await joinProject(none.api, 't', 'ZZZZZZZZ')).toMatchObject({ ok: false, message: "That code doesn't match any project." });
  });

  it('rejects made-up arguments before calling the API (server actions accept anything)', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await updateProject(api, 't', '../users', { name: 'x', description: '' })).toMatchObject({ ok: false });
    expect(await replaceJoinCode(api, 't', 'nope')).toMatchObject({ ok: false });
    expect(await turnOffJoinCode(api, 't', 42)).toMatchObject({ ok: false });
    expect(await setMemberRole(api, 't', projectId, userId, 'ADMIN')).toMatchObject({ ok: false });
    expect(await setMemberRole(api, 't', projectId, 'x', 'OWNER')).toMatchObject({ ok: false });
    expect(await removeMember(api, 't', projectId, '../../users')).toMatchObject({ ok: false });
    expect(await joinProject(api, 't', '   ')).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  it('an ended session is reported as such', async () => {
    const { api } = fakeApi({ status: 401, body: null });
    expect(await replaceJoinCode(api, 't', projectId)).toEqual({ ok: false, sessionEnded: true });
  });

  it('participant prefix: typed any case, sent upper-case; empty clears it; nonsense never sent', async () => {
    const { api, calls } = fakeApi({ status: 200, body: [] });
    expect(await setParticipantPrefix(api, 't', projectId, userId, ' to ')).toEqual({ ok: true });
    expect(await setParticipantPrefix(api, 't', projectId, userId, '')).toEqual({ ok: true });
    expect(await setParticipantPrefix(api, 't', projectId, userId, 'T-O')).toMatchObject({ ok: false, issues: [{ path: 'participantPrefix' }] });
    expect(await setParticipantPrefix(api, 't', 'x', userId, 'TO')).toMatchObject({ ok: false });
    expect(calls).toEqual([
      ['PATCH', `/projects/${projectId}/members/${userId}`, { participantPrefix: 'TO' }],
      ['PATCH', `/projects/${projectId}/members/${userId}`, { participantPrefix: null }],
    ]);
    const clash = fakeApi({ status: 409, body: { message: 'Another member of this project already uses the prefix TO.' } });
    expect(await setParticipantPrefix(clash.api, 't', projectId, userId, 'TO')).toMatchObject({ ok: false, message: expect.stringMatching(/already uses/) });
  });
});
