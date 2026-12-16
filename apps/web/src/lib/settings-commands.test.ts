import { aiConsentStatement } from '@fieldnotes/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiUnavailableError, type ApiClient, type ApiReply } from './api';
import {
  cancelEmailChange,
  checkEmailChangeLink,
  checkUndoEmailLink,
  confirmEmailChange,
  lockEmailChange,
  lockEmailChangeWithToken,
  requestEmailChange,
  savePreferences,
  undoEmailChange,
  updatePlatformAi,
  updateProjectAi,
} from './settings-commands';

const PROJECT = '0b1e7a52-64c1-4a55-9f39-000000000001';
const LINK = 'a'.repeat(43);

function fakeApi(reply: ApiReply) {
  const send = vi.fn(async () => reply);
  const publicPost = vi.fn(async () => reply);
  return { send, publicPost, api: { send, publicPost } as unknown as ApiClient };
}

const choices = { timeZone: '', dateFormat: 'iso', theme: 'dark', textSize: 'large', language: 'en' };

describe('preferences', () => {
  it('saves the choices; an empty time zone means the device’s', async () => {
    const { api, send } = fakeApi({ status: 200, body: {} });
    expect(await savePreferences(api, 't', choices)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith('PATCH', '/me/preferences', 't', { ...choices, timeZone: null });
  });

  it('sends nothing for a value that is not a choice', async () => {
    const { api, send } = fakeApi({ status: 200, body: {} });
    expect(await savePreferences(api, 't', { ...choices, theme: 'neon' })).toMatchObject({ ok: false });
    expect(await savePreferences(api, 't', { ...choices, timeZone: 'Mars/Olympus' })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('changing the email address', () => {
  it('asks for a change with the password, and can cancel it', async () => {
    const asked = fakeApi({ status: 202, body: {} });
    expect(await requestEmailChange(asked.api, 't', { newEmail: ' New@Example.org ', currentPassword: 'secret-1' })).toEqual({ ok: true });
    expect(asked.send).toHaveBeenCalledWith('POST', '/me/email-change', 't', { newEmail: 'new@example.org', currentPassword: 'secret-1' });
    const cancelled = fakeApi({ status: 204, body: null });
    expect(await cancelEmailChange(cancelled.api, 't')).toEqual({ ok: true });
  });

  it('a missing password or a bad address is not sent', async () => {
    const { api, send } = fakeApi({ status: 202, body: {} });
    expect(await requestEmailChange(api, 't', { newEmail: 'new@example.org', currentPassword: '' })).toMatchObject({ issues: [{ path: 'currentPassword' }] });
    expect(await requestEmailChange(api, 't', { newEmail: 'nope', currentPassword: 'x' })).toMatchObject({ issues: [{ path: 'newEmail' }] });
    expect(send).not.toHaveBeenCalled();
  });

  it('checks a link, passing on the visitor’s address; anything odd is "no"', async () => {
    const good = fakeApi({ status: 200, body: { valid: true, newEmail: 'new@example.org', expiresAt: '2026-12-16T10:00:00.000Z' } });
    expect(await checkEmailChangeLink(good.api, LINK, '1.2.3.4')).toMatchObject({ valid: true, newEmail: 'new@example.org' });
    expect(good.publicPost).toHaveBeenCalledWith('/auth/confirm-email/check', { token: LINK }, '1.2.3.4');
    expect(await checkEmailChangeLink(good.api, 'short', null)).toEqual({ valid: false });
    expect(await checkEmailChangeLink(fakeApi({ status: 200, body: { valid: true } }).api, LINK, null)).toEqual({ valid: false });
    expect(await checkEmailChangeLink(fakeApi({ status: 429, body: {} }).api, LINK, null)).toBe('rate_limited');
  });

  it('confirms with the link and the password', async () => {
    const changed = { email: 'new@example.org', signedOut: 2, platformOwner: false };
    const good = fakeApi({ status: 200, body: changed });
    expect(await confirmEmailChange(good.api, LINK, 'secret-1', null)).toEqual({ ok: true, changed });
    expect(await confirmEmailChange(good.api, LINK, '', null)).toMatchObject({ ok: false, issues: [{ path: 'currentPassword' }] });
    expect(good.publicPost).toHaveBeenCalledTimes(1);
    const wrong = fakeApi({ status: 400, body: { message: 'Please fix the problem marked below.', issues: [{ path: 'currentPassword', message: 'Not right' }] } });
    expect(await confirmEmailChange(wrong.api, LINK, 'guess', null)).toMatchObject({ ok: false, issues: [{ message: 'Not right' }] });
  });

  it('locks a change: signed in, or with the token of the page that just confirmed it', async () => {
    const mine = fakeApi({ status: 200, body: {} });
    expect(await lockEmailChange(mine.api, 't')).toEqual({ ok: true });
    expect(mine.send).toHaveBeenCalledWith('POST', '/me/email-change/lock', 't');
    expect(await lockEmailChange(fakeApi({ status: 409, body: { message: 'Nothing to lock' } }).api, 't')).toMatchObject({ ok: false, message: 'Nothing to lock' });
    const page = fakeApi({ status: 204, body: null });
    expect(await lockEmailChangeWithToken(page.api, LINK, '1.2.3.4')).toBe('locked');
    expect(page.publicPost).toHaveBeenCalledWith('/auth/confirm-email/lock', { token: LINK }, '1.2.3.4');
    expect(await lockEmailChangeWithToken(page.api, 'short', null)).toBe('failed');
    expect(await lockEmailChangeWithToken(fakeApi({ status: 409, body: {} }).api, LINK, null)).toBe('too_early');
    expect(await lockEmailChangeWithToken(fakeApi({ status: 400, body: {} }).api, LINK, null)).toBe('failed');
  });

  it('checks and uses an undo link; every link that does not work reads the same', async () => {
    const good = fakeApi({ status: 200, body: { valid: true, email: 'old@example.org', expiresAt: '2026-12-19T10:00:00.000Z' } });
    expect(await checkUndoEmailLink(good.api, LINK, '1.2.3.4')).toMatchObject({ valid: true, email: 'old@example.org' });
    expect(good.publicPost).toHaveBeenCalledWith('/auth/undo-email-change/check', { token: LINK }, '1.2.3.4');
    expect(await checkUndoEmailLink(good.api, 'short', null)).toEqual({ valid: false });
    expect(await checkUndoEmailLink(fakeApi({ status: 200, body: { valid: true } }).api, LINK, null)).toEqual({ valid: false });
    expect(await checkUndoEmailLink(fakeApi({ status: 429, body: {} }).api, LINK, null)).toBe('rate_limited');

    const undone = { email: 'old@example.org', resetEmailSent: true, platformOwner: false };
    const works = fakeApi({ status: 200, body: undone });
    expect(await undoEmailChange(works.api, LINK, '1.2.3.4')).toEqual({ ok: true, undone });
    expect(works.publicPost).toHaveBeenCalledWith('/auth/undo-email-change', { token: LINK }, '1.2.3.4');
    expect(await undoEmailChange(works.api, 'short', null)).toMatchObject({ ok: false });
    expect(works.publicPost).toHaveBeenCalledTimes(1);
    expect(await undoEmailChange(fakeApi({ status: 400, body: {} }).api, LINK, null)).toMatchObject({ ok: false, message: expect.stringContaining("doesn't work") });
    expect(await undoEmailChange(fakeApi({ status: 429, body: {} }).api, LINK, null)).toMatchObject({ ok: false });
  });

  it('a server that is down or says "not now" (the client throws) gives a message, not an error page', async () => {
    const down = { publicPost: vi.fn(async () => Promise.reject(new ApiUnavailableError('503'))) } as unknown as ApiClient;
    expect(await confirmEmailChange(down, LINK, 'secret-1', null)).toMatchObject({ ok: false, message: expect.stringContaining('try again') });
    expect(await undoEmailChange(down, LINK, null)).toMatchObject({ ok: false, message: expect.stringContaining('again') });
    expect(await lockEmailChangeWithToken(down, LINK, null)).toBe('failed');
  });
});

describe('AI switches', () => {
  it('turning a project on needs the tick', async () => {
    const { api, send } = fakeApi({ status: 200, body: {} });
    expect(await updateProjectAi(api, 't', PROJECT, { enabled: true, provider: 'openai', confirmed: false })).toMatchObject({
      ok: false,
      message: 'Tick the confirmation first.',
    });
    expect(send).not.toHaveBeenCalled();
    expect(await updateProjectAi(api, 't', PROJECT, { enabled: true, provider: 'openai', confirmed: true })).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith('PUT', `/projects/${PROJECT}/ai`, 't', { enabled: true, provider: 'openai', confirmed: true });
    expect(await updateProjectAi(api, 't', '../admin', { enabled: false })).toMatchObject({ ok: false });
  });

  it('the server’s switch and limit: only real values are sent', async () => {
    const { api, send } = fakeApi({ status: 200, body: {} });
    expect(await updatePlatformAi(api, 't', { dailyLimit: Number('abc') })).toMatchObject({ ok: false });
    expect(await updatePlatformAi(api, 't', { dailyLimit: 0 })).toMatchObject({ ok: false });
    expect(await updatePlatformAi(api, 't', { enabled: 'yes' })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
    expect(await updatePlatformAi(api, 't', { dailyLimit: 8 })).toEqual({ ok: true });
  });

  it('what is confirmed names the service', () => {
    expect(aiConsentStatement('OpenAI')).toBe(
      'Participant answers, notes and transcripts, with recognised personal details removed, will be sent to OpenAI. My consent forms and ethics approval allow this.',
    );
  });
});
