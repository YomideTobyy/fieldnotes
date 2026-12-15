import { describe, expect, it } from 'vitest';
import { createApiClient, OfflineError, type ApiClient } from '../api/client';
import { changePassword, leaveProject, runAccountCall, signedOutText, signOutOthers } from './account';
import { createSession } from './session';
import { memoryStore } from './storage';

const SERVER = 'http://192.168.1.20:3000';
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A signed-in phone session whose server answers with `api`. */
async function signedIn(api: Partial<ApiClient>) {
  const user = { id: crypto.randomUUID(), email: 'eno@example.com', name: 'Eno', isPlatformOwner: false, isActive: true, createdAt: new Date().toISOString() };
  const base = {
    serverUrl: SERVER,
    login: async () => ({ accessToken: 'a', tokenType: 'Bearer' as const, expiresIn: 900, refreshToken: 'r', refreshExpiresIn: 99999, user }),
    ...api,
  } as ApiClient;
  const store = memoryStore();
  const session = createSession({ store, apiFor: () => base });
  await session.load();
  await session.signIn(SERVER, user.email, 'right-password');
  return { session, store };
}

describe('your account from the phone (Phase 9)', () => {
  it('the API client sends each change and reads the answer', async () => {
    const sent: [string, string, unknown][] = [];
    const client = createApiClient(SERVER, async (url, init) => {
      const path = String(url).slice(SERVER.length);
      sent.push([init?.method ?? 'GET', path, init?.body ? JSON.parse(String(init.body)) : undefined]);
      if (path === '/me/password') {
        return json(400, { message: 'Please fix the problem marked below.', issues: [{ path: 'currentPassword', message: 'That is not your current password.' }] });
      }
      if (path === '/me/sign-out-others') return json(200, { signedOut: 2 });
      if (path.endsWith('/leave')) return json(204, null);
      return json(401, {});
    });
    expect(await client.changePassword('t', 'guess', 'new-password-1')).toEqual({
      ok: false,
      status: 400,
      message: 'Please fix the problem marked below.',
      issues: [{ path: 'currentPassword', message: 'That is not your current password.' }],
    });
    expect(await client.signOutOthers('t')).toEqual({ ok: true, value: { signedOut: 2 } });
    expect(await client.leaveProject('t', 'p1')).toEqual({ ok: true, value: null });
    expect(await client.renameMe('t', 'Ada')).toBeNull(); // 401: token not accepted
    expect(sent).toEqual([
      ['POST', '/me/password', { currentPassword: 'guess', newPassword: 'new-password-1' }],
      ['POST', '/me/sign-out-others', undefined],
      ['POST', '/projects/p1/leave', undefined],
      ['PATCH', '/me', { name: 'Ada' }],
    ]);
  });

  it('renaming updates the name kept on the phone (and after a restart)', async () => {
    const { session, store } = await signedIn({
      renameMe: async (_t, name) => ({ ok: true, value: { id: 'x', email: 'eno@example.com', name, isPlatformOwner: false, isActive: true, createdAt: new Date().toISOString() } }),
    });
    expect(await session.rename('  ')).toMatchObject({ ok: false, field: 'name' });
    expect(await session.rename('  Eno Bassey ')).toEqual({ ok: true, value: 'Eno Bassey' });
    expect(session.state()).toMatchObject({ status: 'signed_in', user: { name: 'Eno Bassey' } });
    const restarted = createSession({ store, apiFor: () => ({}) as ApiClient });
    await restarted.load();
    expect(restarted.state()).toMatchObject({ user: { name: 'Eno Bassey' } });
  });

  it('checks a new password on the phone before sending it', async () => {
    let calls = 0;
    const { session } = await signedIn({ changePassword: async () => ((calls += 1), { ok: true, value: { signedOut: 1 } }) });
    expect(await changePassword(session, { currentPassword: 'old-pass-1', newPassword: 'short', repeatPassword: 'short' })).toMatchObject({
      ok: false,
      field: 'newPassword',
    });
    expect(
      await changePassword(session, { currentPassword: 'old-pass-1', newPassword: 'new-password-1', repeatPassword: 'new-password-2' }),
    ).toMatchObject({ ok: false, field: 'repeatPassword' });
    expect(calls).toBe(0);
    expect(
      await changePassword(session, { currentPassword: 'old-pass-1', newPassword: 'new-password-1', repeatPassword: 'new-password-1' }),
    ).toEqual({ ok: true, value: { signedOut: 1 } });
  });

  it("explains the server's refusals, being offline, and a lost session", async () => {
    const { session } = await signedIn({
      leaveProject: async () => ({ ok: false, status: 409, message: 'A project must always have at least one active research lead.', issues: [] }),
      signOutOthers: async () => {
        throw new OfflineError(SERVER, new Error('no signal'));
      },
    });
    expect(await leaveProject(session, 'p1')).toMatchObject({ ok: false, detail: /at least one active research lead/ });
    expect(await signOutOthers(session)).toMatchObject({ ok: false, title: "Can't reach the server" });
    expect(await runAccountCall(async () => null, 'x')).toMatchObject({ ok: false, title: 'Signed out' });
    expect(await runAccountCall(async () => ({ ok: false, status: 429, message: '', issues: [] }), 'x')).toMatchObject({
      title: 'Too many attempts',
    });
  });

  it('says how many devices were signed out', () => {
    expect(signedOutText(0)).toMatch(/not signed in anywhere else/);
    expect(signedOutText(2)).toBe('Signed out of 2 other devices.');
  });
});
