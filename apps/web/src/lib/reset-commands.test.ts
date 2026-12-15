import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiClient, ApiReply } from './api';
import { checkResetLink, makeLeadResetLink, requestResetEmail, resetWithLink, sendResetEmail, sendTestEmail } from './reset-commands';

const resetToken = 'T'.repeat(40) + '-_x';

function fakeApi(reply: ApiReply) {
  const calls: unknown[][] = [];
  const record = async (...args: unknown[]) => {
    calls.push(args.filter((a) => a !== undefined));
    return reply;
  };
  const api = {
    send: (method: string, path: string, _token: string, body?: unknown) => record(method, path, body),
    publicPost: (path: string, body: unknown, ip: string | null) => record('PUBLIC', path, body, ip),
  } as unknown as ApiClient;
  return { api, calls };
}

describe('reset links in the dashboard (Phase 9)', () => {
  it('turns the API token into a link on the dashboard, with the token after "#"', async () => {
    const projectId = randomUUID();
    const userId = randomUUID();
    const expiresAt = new Date().toISOString();
    const { api, calls } = fakeApi({ status: 201, body: { token: resetToken, expiresAt } });
    expect(await makeLeadResetLink(api, 't', projectId, userId, 'https://fieldnotes.example.org')).toEqual({
      ok: true,
      url: `https://fieldnotes.example.org/reset-password#token=${resetToken}`,
      expiresAt,
    });
    expect(calls).toEqual([['POST', `/projects/${projectId}/members/${userId}/reset-link`]]);
  });

  it('the platform owner gets no link: "Send reset email" only says it was sent (Phase 9g)', async () => {
    const userId = randomUUID();
    const { api, calls } = fakeApi({ status: 202, body: { message: 'Sent.' } });
    expect(await sendResetEmail(api, 't', userId)).toEqual({ ok: true, message: 'Sent.' });
    expect(calls).toEqual([['POST', `/users/${userId}/send-reset-email`]]);
    const off = fakeApi({ status: 409, body: { message: 'Password recovery by email is off on this server.' } });
    expect(await sendResetEmail(off.api, 't', userId)).toMatchObject({ ok: false, message: /is off/ });
    const odd = fakeApi({ status: 202, body: {} });
    expect((await sendResetEmail(odd.api, 't', '../users')).ok).toBe(false);
    expect(odd.calls).toEqual([]);
  });

  it("passes on the API's refusal (the other-project rule), and sends nothing for odd ids", async () => {
    const refused = fakeApi({
      status: 403,
      body: { message: 'This person is also in another project; they must use email recovery or ask the platform owner.' },
    });
    expect(await makeLeadResetLink(refused.api, 't', randomUUID(), randomUUID(), 'https://x.example.org')).toMatchObject({
      ok: false,
      message: /also in another project/,
    });
    const odd = fakeApi({ status: 201, body: {} });
    expect((await makeLeadResetLink(odd.api, 't', '../users', randomUUID(), 'https://x.example.org')).ok).toBe(false);
    expect(odd.calls).toEqual([]);
  });

  it('checks a link, passing on the visitor address; anything odd is "not valid"', async () => {
    const good = fakeApi({ status: 200, body: { valid: true, email: 'eno@example.com', expiresAt: new Date().toISOString() } });
    expect(await checkResetLink(good.api, resetToken, '203.0.113.9')).toMatchObject({ valid: true, email: 'eno@example.com' });
    expect(good.calls).toEqual([['PUBLIC', '/auth/reset-password/check', { token: resetToken }, '203.0.113.9']]);

    const none = fakeApi({ status: 200, body: { valid: true } });
    expect(await checkResetLink(none.api, 'cut-off', null)).toEqual({ valid: false });
    expect(none.calls).toEqual([]);
    expect(await checkResetLink(none.api, resetToken, null)).toEqual({ valid: false }); // malformed answer
    expect(await checkResetLink(fakeApi({ status: 429, body: {} }).api, resetToken, null)).toBe('rate_limited');
  });

  it('chooses a new password: rules and repeat checked before sending', async () => {
    const { api, calls } = fakeApi({ status: 204, body: null });
    expect(await resetWithLink(api, resetToken, { password: 'short', repeatPassword: 'short' }, null)).toMatchObject({
      ok: false,
      issues: [{ path: 'password' }],
    });
    expect(await resetWithLink(api, resetToken, { password: 'long-enough-1', repeatPassword: 'long-enough-2' }, null)).toMatchObject({
      ok: false,
      issues: [{ path: 'repeatPassword' }],
    });
    expect(calls).toEqual([]);
    expect(await resetWithLink(api, resetToken, { password: 'long-enough-1', repeatPassword: 'long-enough-1' }, '198.51.100.7')).toEqual({ ok: true });
    expect(calls).toEqual([['PUBLIC', '/auth/reset-password', { token: resetToken, password: 'long-enough-1' }, '198.51.100.7']]);

    const used = fakeApi({ status: 400, body: { message: 'This link has expired or was already used. Ask for a new one.' } });
    expect(await resetWithLink(used.api, resetToken, { password: 'long-enough-1', repeatPassword: 'long-enough-1' }, null)).toMatchObject({
      ok: false,
      message: /expired or was already used/,
    });
  });

  it('forgot password: the same message whatever the account; only odd input, limits and "off" are reported', async () => {
    const { api, calls } = fakeApi({ status: 202, body: { message: 'whatever the API says' } });
    const sent = await requestResetEmail(api, ' Eno@Example.com ', '203.0.113.9');
    expect(sent).toMatchObject({ ok: true, message: expect.stringMatching(/^If an account with this email exists/) });
    expect(calls).toEqual([['PUBLIC', '/auth/forgot-password', { email: 'eno@example.com' }, '203.0.113.9']]);

    const none = fakeApi({ status: 202, body: {} });
    expect(await requestResetEmail(none.api, 'not an email', null)).toMatchObject({ ok: false, issues: [{ path: 'email' }] });
    expect(none.calls).toEqual([]);
    expect(await requestResetEmail(fakeApi({ status: 429, body: {} }).api, 'a@example.com', null)).toMatchObject({ ok: false, message: /Too many/ });
    expect(await requestResetEmail(fakeApi({ status: 404, body: { message: 'Password recovery by email is off on this server.' } }).api, 'a@example.com', null)).toMatchObject({
      ok: false,
      message: /off on this server/,
    });
  });

  it('test email: says where it went', async () => {
    const { api, calls } = fakeApi({ status: 202, body: { sentTo: 'owner@example.org' } });
    expect(await sendTestEmail(api, 't')).toEqual({ ok: true, sentTo: 'owner@example.org' });
    expect(calls).toEqual([['POST', '/users/test-email']]);
  });
});
