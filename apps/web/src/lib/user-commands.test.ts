import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { generatePassword, PASSWORD_ALPHABET } from './passwords';
import { createUser, replaceJoinCode, resetPassword, setActive, turnOffJoinCode, updateUser } from './user-commands';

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

const userId = randomUUID();

describe('user commands', () => {
  it('create: normalises and sends; nothing is sent when invalid', async () => {
    const { api, calls } = fakeApi({ status: 201, body: { id: userId } });
    const ok = await createUser(api, 't', { email: ' Eno@Example.com ', name: ' Eno ', role: 'ENUMERATOR', password: 'long-enough-1' });
    expect(ok).toMatchObject({ ok: true, user: { id: userId } });
    expect(calls).toEqual([
      ['POST', '/users', { email: 'eno@example.com', name: 'Eno', role: 'ENUMERATOR', password: 'long-enough-1' }],
    ]);

    const bad = fakeApi({ status: 201, body: {} });
    const result = await createUser(bad.api, 't', { email: 'nope', name: '', role: 'SUPERUSER', password: 'short' });
    expect(result.ok).toBe(false);
    const paths = 'issues' in result ? result.issues.map((i) => i.path).sort() : [];
    expect(paths).toEqual(['email', 'name', 'password', 'role']);
    expect(bad.calls).toEqual([]);
  });

  it("passes on the API's refusals (taken email, admin rules)", async () => {
    const taken = fakeApi({ status: 409, body: { message: 'A user with this email already exists' } });
    expect(await createUser(taken.api, 't', { email: 'a@example.com', name: 'A', role: 'ADMIN', password: 'long-enough-1' })).toMatchObject({
      ok: false,
      message: 'A user with this email already exists',
    });
    const self = fakeApi({ status: 403, body: { message: 'You cannot deactivate your own account.' } });
    expect(await setActive(self.api, 't', userId, false)).toMatchObject({ ok: false, message: 'You cannot deactivate your own account.' });
  });

  it('update sends only what changed; an empty role is left out', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    await updateUser(api, 't', userId, { name: 'New name', role: '' });
    await updateUser(api, 't', userId, { name: 'X', role: 'ADMIN' });
    expect(calls).toEqual([
      ['PATCH', `/users/${userId}`, { name: 'New name' }],
      ['PATCH', `/users/${userId}`, { name: 'X', role: 'ADMIN' }],
    ]);
  });

  it('deactivate, reactivate and reset password call the right routes', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    await setActive(api, 't', userId, false);
    await setActive(api, 't', userId, true);
    await resetPassword(api, 't', userId, 'another-password');
    expect(calls).toEqual([
      ['POST', `/users/${userId}/deactivate`],
      ['POST', `/users/${userId}/reactivate`],
      ['POST', `/users/${userId}/reset-password`, { password: 'another-password' }],
    ]);
  });

  it('rejects made-up arguments before calling the API', async () => {
    const { api, calls } = fakeApi({ status: 200, body: {} });
    expect(await setActive(api, 't', 'not-a-uuid', false)).toMatchObject({ ok: false });
    expect(await setActive(api, 't', userId, 'yes')).toMatchObject({ ok: false });
    expect(await updateUser(api, 't', '../users', { name: 'x', role: '' })).toMatchObject({ ok: false });
    expect(await resetPassword(api, 't', userId, 'short')).toMatchObject({ ok: false, issues: [{ path: 'password' }] });
    expect(calls).toEqual([]);
  });
});

describe('generated passwords', () => {
  it('are long, readable and from the safe alphabet', () => {
    const password = generatePassword();
    expect(password).toMatch(/^[^-]{4}(-[^-]{4}){3}$/);
    for (const ch of password.replaceAll('-', '')) expect(PASSWORD_ALPHABET).toContain(ch);
    expect(PASSWORD_ALPHABET).not.toMatch(/[0O1lI]/);
    expect(new Set(Array.from({ length: 50 }, () => generatePassword())).size).toBe(50);
  });

  it('skip the bytes that would make some characters likelier (no modulo bias)', () => {
    // 255 is above the largest multiple of the alphabet size, so it must be skipped.
    let calls = 0;
    const random = (bytes: Uint8Array) => {
      calls += 1;
      return bytes.fill(calls === 1 ? 255 : 0);
    };
    expect(generatePassword(4, random)).toBe('aaaa');
    expect(calls).toBe(2);
  });

  it('join code: replace and turn off call the API, and pass on refusals', async () => {
    const replaced = fakeApi({ status: 200, body: { code: 'K7MPQ2XR', createdAt: new Date().toISOString() } });
    expect(await replaceJoinCode(replaced.api, 't')).toEqual({ ok: true });
    expect(replaced.calls).toEqual([['POST', '/join-code']]);

    const off = fakeApi({ status: 204, body: null });
    expect(await turnOffJoinCode(off.api, 't')).toEqual({ ok: true });
    expect(off.calls).toEqual([['DELETE', '/join-code']]);

    const ended = fakeApi({ status: 401, body: null });
    expect(await replaceJoinCode(ended.api, 't')).toEqual({ ok: false, sessionEnded: true });
    const refused = fakeApi({ status: 403, body: { message: 'Forbidden resource' } });
    expect(await turnOffJoinCode(refused.api, 't')).toMatchObject({ ok: false, message: 'Forbidden resource' });
  });
});
