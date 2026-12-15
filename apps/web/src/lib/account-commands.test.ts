import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { changeMyPassword, leaveProject, renameMe, signedOutText, signOutOthers } from './account-commands';
import type { ApiClient, ApiReply } from './api';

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

describe('account commands (Phase 9)', () => {
  it('rename: trims and sends; nothing is sent when empty', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await renameMe(api, 't', '  Ada  ')).toEqual({ ok: true });
    expect(calls).toEqual([['PATCH', '/me', { name: 'Ada' }]]);

    const empty = fakeApi({ status: 200, body: {} });
    expect((await renameMe(empty.api, 't', '  ')).ok).toBe(false);
    expect(empty.calls).toEqual([]);
  });

  it('password: checks the rules and the repeat before sending', async () => {
    const { api, calls } = fakeApi({ status: 200, body: { signedOut: 2 } });
    const ok = await changeMyPassword(api, 't', {
      currentPassword: 'old-password-1',
      newPassword: 'new-password-1',
      repeatPassword: 'new-password-1',
    });
    expect(ok).toEqual({ ok: true, signedOut: 2 });
    // The repeat never goes to the API.
    expect(calls).toEqual([['POST', '/me/password', { currentPassword: 'old-password-1', newPassword: 'new-password-1' }]]);

    const none = fakeApi({ status: 200, body: { signedOut: 0 } });
    const short = await changeMyPassword(none.api, 't', { currentPassword: 'x', newPassword: 'short', repeatPassword: 'short' });
    expect('issues' in short && short.issues.map((i) => i.path)).toEqual(['newPassword']);
    const differ = await changeMyPassword(none.api, 't', {
      currentPassword: 'old-password-1',
      newPassword: 'new-password-1',
      repeatPassword: 'new-password-2',
    });
    expect('issues' in differ && differ.issues.map((i) => i.path)).toEqual(['repeatPassword']);
    expect(none.calls).toEqual([]);
  });

  it("passes on the API's answer for a wrong current password, and a lost session", async () => {
    const wrong = fakeApi({
      status: 400,
      body: { message: 'Please fix the problem marked below.', issues: [{ path: 'currentPassword', message: 'That is not your current password.' }] },
    });
    const result = await changeMyPassword(wrong.api, 't', {
      currentPassword: 'guess-guess-1',
      newPassword: 'new-password-1',
      repeatPassword: 'new-password-1',
    });
    expect(result).toEqual({
      ok: false,
      message: 'Please fix the problem marked below.',
      issues: [{ path: 'currentPassword', message: 'That is not your current password.' }],
    });
    const ended = fakeApi({ status: 401, body: {} });
    expect(await signOutOthers(ended.api, 't')).toEqual({ ok: false, sessionEnded: true });
  });

  it('sign out elsewhere, and leaving a project', async () => {
    const { api, calls } = fakeApi({ status: 200, body: { signedOut: 1 } });
    expect(await signOutOthers(api, 't')).toEqual({ ok: true, signedOut: 1 });
    expect(calls).toEqual([['POST', '/me/sign-out-others']]);

    const projectId = randomUUID();
    const left = fakeApi({ status: 204, body: null });
    expect(await leaveProject(left.api, 't', projectId)).toEqual({ ok: true });
    expect(left.calls).toEqual([['POST', `/projects/${projectId}/leave`]]);

    const bad = fakeApi({ status: 204, body: null });
    expect((await leaveProject(bad.api, 't', '../users')).ok).toBe(false);
    expect(bad.calls).toEqual([]);

    const last = fakeApi({ status: 409, body: { message: 'A project must always have at least one active research lead.' } });
    expect(await leaveProject(last.api, 't', projectId)).toMatchObject({ ok: false, message: /at least one active research lead/ });
  });

  it('says how many devices were signed out', () => {
    expect(signedOutText(0)).toMatch(/not signed in anywhere else/);
    expect(signedOutText(1)).toBe('Signed out of 1 other device.');
    expect(signedOutText(3)).toBe('Signed out of 3 other devices.');
  });
});
