import { DEFAULT_PREFERENCES, readPreferences, type Preferences } from '@fieldnotes/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createApiClient, OfflineError, type ApiClient } from '../api/client';
import { cancelEmailChange, emailChangeStatus, requestEmailChange } from '../auth/account';
import { createSession } from '../auth/session';
import { memoryStore } from '../auth/storage';
import { applyStyle, t } from '../i18n';
import { createPreferencesStore } from './preferences';

const SERVER = 'http://192.168.1.20:3000';
const DARK: Preferences = { ...DEFAULT_PREFERENCES, theme: 'dark', timeZone: 'Africa/Lagos' };

async function phone(api: Partial<ApiClient>) {
  const user = { id: 'user-1', email: 'eno@example.com', name: 'Eno', isPlatformOwner: false, isActive: true, createdAt: new Date().toISOString() };
  const server = {
    serverUrl: SERVER,
    login: async () => ({ accessToken: 'a', tokenType: 'Bearer' as const, expiresIn: 900, refreshToken: 'r', refreshExpiresIn: 99999, user }),
    ...api,
  } as ApiClient;
  const session = createSession({ store: memoryStore(), apiFor: () => server });
  await session.load();
  await session.signIn(SERVER, user.email, 'right-password');
  return { session, server };
}
const offline = async () => {
  throw new OfflineError(SERVER, 'no signal');
};

describe('preferences on the phone (Phase 10)', () => {
  it('come from the account, and stay on the phone for when there is no connection', async () => {
    const { session, server } = await phone({ preferences: async () => ({ ok: true, value: DARK }) });
    const store = memoryStore();
    const first = createPreferencesStore({ session, store });
    expect(first.state()).toEqual(DEFAULT_PREFERENCES);
    await first.open('user-1');
    expect(first.state()).toEqual(DARK);

    // The app starts again, offline.
    server.preferences = offline;
    const second = createPreferencesStore({ session, store });
    await second.open('user-1');
    expect(second.state()).toEqual(DARK);

    // Another account on the same phone has its own.
    await second.open('user-2');
    expect(second.state()).toEqual(DEFAULT_PREFERENCES);
    second.close();
    expect(second.state()).toEqual(DEFAULT_PREFERENCES);
  });

  it('are changed on the server first: offline changes nothing and says so', async () => {
    const { session, server } = await phone({
      preferences: async () => ({ ok: true, value: DARK }),
      savePreferences: async (_token, changes) => ({ ok: true, value: { ...DARK, ...changes } as Preferences }),
    });
    const preferences = createPreferencesStore({ session, store: memoryStore() });
    await preferences.open('user-1');
    let drawn = 0;
    preferences.subscribe(() => (drawn += 1));
    expect(await preferences.save({ textSize: 'large' })).toMatchObject({ ok: true });
    expect(preferences.state()).toEqual({ ...DARK, textSize: 'large' });
    expect(drawn).toBe(1);

    server.savePreferences = offline;
    expect(await preferences.save({ theme: 'light' })).toMatchObject({ ok: false, title: "Can't reach the server" });
    expect(preferences.state().theme).toBe('dark');
  });

  it("an answer that arrives after someone else signed in is not shown to them", async () => {
    let answer!: (value: Preferences) => void;
    const { session } = await phone({
      preferences: () => new Promise((resolve) => (answer = (value) => resolve({ ok: true, value }))),
    });
    const preferences = createPreferencesStore({ session, store: memoryStore() });
    const opening = preferences.open('user-1');
    await new Promise((resolve) => setTimeout(resolve, 5));
    preferences.close();
    answer(DARK);
    await opening;
    expect(preferences.state()).toEqual(DEFAULT_PREFERENCES);
  });

  it('a server from before Phase 10, or one with newer choices, breaks nothing', async () => {
    const { session } = await phone({ preferences: async () => ({ ok: false, status: 404, message: 'Not found', issues: [] }) });
    const preferences = createPreferencesStore({ session, store: memoryStore() });
    await preferences.open('user-1');
    expect(preferences.state()).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences({ ...DARK, language: 'xx' })).toEqual(DARK);
  });
});

describe('the way things are shown', () => {
  afterEach(() => applyStyle(DEFAULT_PREFERENCES));

  it('follows the preferences at once, everywhere', () => {
    applyStyle({ ...DARK, dateFormat: 'dmy' });
    expect(t.when('2026-12-16T23:30:00Z')).toBe('17/12/2026, 00:30');
    expect(t.day('2026-12-16')).toBe('16/12/2026');
    applyStyle({ ...DARK, dateFormat: 'iso', timeZone: 'America/New_York' });
    expect(t.when('2026-12-16T23:30:00Z')).toBe('2026-12-16, 18:30');
  });
});

describe('changing your email address from the phone', () => {
  it('sends the new address and the password, and can be cancelled', async () => {
    const sent: [string, string, unknown][] = [];
    const pending = { newEmail: 'new@example.org', expiresAt: '2026-12-16T10:00:00.000Z' };
    const client = createApiClient(SERVER, async (url, init) => {
      sent.push([init?.method ?? 'GET', String(url).slice(SERVER.length), init?.body ? JSON.parse(String(init.body)) : undefined]);
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ available: true, pending: init?.method === 'POST' ? pending : null }), { status: init?.method === 'POST' ? 202 : 200 });
    });
    const { session } = await phone({ emailChange: client.emailChange, requestEmailChange: client.requestEmailChange, cancelEmailChange: client.cancelEmailChange });
    // (A server from before the undo link doesn't send undoUntil and lockFrom.)
    expect(await emailChangeStatus(session)).toEqual({ available: true, pending: null, undoUntil: null, lockFrom: null });
    expect(await requestEmailChange(session, { newEmail: 'nope', currentPassword: 'x' })).toMatchObject({ ok: false, field: 'newEmail' });
    expect(await requestEmailChange(session, { newEmail: ' New@example.org', currentPassword: 'secret-12' })).toEqual({ ok: true, value: { available: true, pending, undoUntil: null, lockFrom: null } });
    expect(await cancelEmailChange(session)).toEqual({ ok: true, value: null });
    expect(sent).toEqual([
      ['GET', '/me/email-change', undefined],
      ['POST', '/me/email-change', { newEmail: 'new@example.org', currentPassword: 'secret-12' }],
      ['DELETE', '/me/email-change', undefined],
    ]);
  });

  it('is not offered when the server cannot say (offline, or an older server)', async () => {
    const { session } = await phone({ emailChange: offline });
    expect(await emailChangeStatus(session)).toBeNull();
  });
});
