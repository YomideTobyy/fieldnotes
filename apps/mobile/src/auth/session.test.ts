import { randomUUID } from 'node:crypto';
import type { AuthResponse } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import { createApiClient, normalizeServerUrl, OfflineError, type ApiClient } from '../api/client';
import { createSession, signInMessage } from './session';
import { memoryStore } from './storage';

const SERVER = 'http://192.168.1.20:3000';

function auth(n: number): AuthResponse {
  return {
    accessToken: `access-${n}`,
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshToken: `refresh-${n}`,
    refreshExpiresIn: 30 * 24 * 3600,
    user: { id: randomUUID(), email: 'eno@example.com', name: 'Eno', isPlatformOwner: false, isActive: true, createdAt: new Date().toISOString() },
  };
}

/** A fake server: refresh tokens work once (like the real API); can be switched "offline". */
function fakeServer() {
  let issued = 1;
  const valid = new Set(['refresh-1']);
  const calls = { login: 0, refresh: 0, logout: [] as string[], reuse: false, join: [] as unknown[], joinProject: [] as unknown[] };
  let offline = false;
  const api: ApiClient = {
    serverUrl: SERVER,
    async login(email, password) {
      calls.login += 1;
      if (offline) throw new OfflineError(SERVER, new Error('no signal'));
      if (password !== 'right-password') return 'invalid';
      return auth(1);
    },
    async refresh(token) {
      calls.refresh += 1;
      await new Promise((r) => setTimeout(r, 20));
      if (offline) throw new OfflineError(SERVER, new Error('no signal'));
      if (!valid.has(token)) {
        calls.reuse = true;
        valid.clear();
        return null;
      }
      valid.delete(token);
      issued += 1;
      valid.add(`refresh-${issued}`);
      return auth(issued);
    },
    async logout(token) {
      if (offline) throw new OfflineError(SERVER, new Error('no signal'));
      calls.logout.push(token);
    },
    me: async () => null,
    syncForms: async () => null,
    async register(details) {
      calls.join.push(details);
      if (offline) throw new OfflineError(SERVER, new Error('no signal'));
      if (details.email === 'taken@example.com') return { refused: 'email_taken', message: 'already exists' };
      return auth(1);
    },
    async joinProject(token, code) {
      calls.joinProject.push([token, code]);
      if (offline) throw new OfflineError(SERVER, new Error('no signal'));
      if (code !== 'K7MPQ2XR') return { refused: 'no_such_code', message: "That code doesn't match any project." };
      return { id: randomUUID(), name: 'Water study', description: null, createdAt: new Date().toISOString(), role: 'COLLECTOR' };
    },
    submit: async () => null,
    sendParticipants: async () => null,
    myParticipants: async () => null,
    removedItems: async () => ({ voided: [], erased: [] }),
    sendInterviews: async () => null,
    uploadRecording: async () => null,
    renameMe: async (_token, name) => ({ ok: true, value: { ...auth(1).user, name } }),
    changePassword: async () => ({ ok: true, value: { signedOut: 0 } }),
    signOutOthers: async () => ({ ok: true, value: { signedOut: 0 } }),
    preferences: async () => null,
    savePreferences: async () => null,
    emailChange: async () => null,
    requestEmailChange: async () => null,
    cancelEmailChange: async () => null,
    leaveProject: async () => ({ ok: true, value: null }),
    recoveryOptions: async () => ({ email: false }),
    forgotPassword: async () => 'off',
  };
  return {
    api,
    calls,
    goOffline: () => (offline = true),
    endAllSessions: () => valid.clear(),
  };
}

function setup() {
  const server = fakeServer();
  const store = memoryStore();
  let clock = 1_000_000;
  const make = () => createSession({ store, apiFor: () => server.api, now: () => clock });
  return { server, store, make, advance: (ms: number) => (clock += ms) };
}

describe('phone session', () => {
  it('signs in, and the next app start is signed in without any network call', async () => {
    const { server, make } = setup();
    const first = make();
    await first.load();
    expect(first.state()).toEqual({ status: 'signed_out' });
    expect(await first.signIn(' 192.168.1.20:3000/ ', ' eno@example.com ', 'right-password')).toEqual({ ok: true });
    expect(first.state()).toMatchObject({ status: 'signed_in', serverUrl: SERVER, user: { name: 'Eno' } });

    server.goOffline();
    const restarted = make(); // the app is closed and opened again, offline
    await restarted.load();
    expect(restarted.state()).toMatchObject({ status: 'signed_in', user: { name: 'Eno' } });
    expect(await restarted.accessToken()).toBe('access-1');
    expect(server.calls.login).toBe(1);
  });

  it('explains failed sign-ins', async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    expect(await session.signIn('', 'e@example.com', 'x')).toEqual({ ok: false, error: 'bad_address' });
    expect(await session.signIn('ftp://server', 'e@example.com', 'x')).toEqual({ ok: false, error: 'bad_address' });
    expect(await session.signIn(SERVER, 'e@example.com', 'wrong')).toEqual({ ok: false, error: 'invalid', serverUrl: SERVER });
    server.goOffline();
    expect(await session.signIn(SERVER, 'e@example.com', 'right-password')).toEqual({ ok: false, error: 'offline', serverUrl: SERVER });
    expect(session.state()).toEqual({ status: 'signed_out' });
  });

  it('refreshes once for many simultaneous requests (a second use would end the session)', async () => {
    const { server, make, advance } = setup();
    const session = make();
    await session.load();
    await session.signIn(SERVER, 'eno@example.com', 'right-password');
    advance(16 * 60 * 1000); // the 15-minute access token has expired

    const tokens = await Promise.all(Array.from({ length: 6 }, () => session.accessToken()));
    expect(tokens).toEqual(Array(6).fill('access-2'));
    expect(server.calls.refresh).toBe(1);
    expect(server.calls.reuse).toBe(false);
  });

  it('being offline never signs the phone out (the refresh is simply tried again later)', async () => {
    const { server, make, advance } = setup();
    const session = make();
    await session.load();
    await session.signIn(SERVER, 'eno@example.com', 'right-password');
    advance(16 * 60 * 1000);

    server.goOffline();
    await expect(session.accessToken()).rejects.toThrow(OfflineError);
    expect(session.state().status).toBe('signed_in');
    // A failed attempt doesn't block the next one.
    await expect(session.accessToken()).rejects.toThrow(OfflineError);
    expect(server.calls.refresh).toBe(2);
  });

  it('a session ended at the server signs the phone out and forgets the tokens', async () => {
    const { server, store, make, advance } = setup();
    const session = make();
    await session.load();
    await session.signIn(SERVER, 'eno@example.com', 'right-password');
    server.endAllSessions(); // deactivated, or password reset by an admin
    advance(16 * 60 * 1000);

    expect(await session.accessToken()).toBeNull();
    expect(session.state()).toEqual({ status: 'signed_out', reason: 'ended' });
    const restarted = make();
    await restarted.load();
    expect(restarted.state()).toEqual({ status: 'signed_out' });
    expect(await store.get('fieldnotes.session.v1')).toBeNull();
  });

  it('signing out works offline too, and ends the server session when it can', async () => {
    const { server, make } = setup();
    const online = make();
    await online.load();
    await online.signIn(SERVER, 'eno@example.com', 'right-password');
    await online.signOut();
    expect(server.calls.logout).toEqual(['refresh-1']);
    expect(online.state()).toEqual({ status: 'signed_out' });

    const offline = setup();
    const s = offline.make();
    await s.load();
    await s.signIn(SERVER, 'eno@example.com', 'right-password');
    offline.server.goOffline();
    await s.signOut();
    expect(s.state()).toEqual({ status: 'signed_out' });
  });

  it('authorized(): a refused token gets one refresh and one retry; an ended session signs out', async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    await session.signIn(SERVER, 'eno@example.com', 'right-password');

    // The server refuses the first token once (e.g. the phone's clock is off).
    const seen: string[] = [];
    const result = await session.authorized(async (_api, token) => {
      seen.push(token);
      return token === 'access-1' ? null : 'forms';
    });
    expect(result).toBe('forms');
    expect(seen).toEqual(['access-1', 'access-2']);
    expect(server.calls.refresh).toBe(1);

    // The session was ended at the server: the retry can't happen, and the phone signs out.
    server.endAllSessions();
    expect(await session.authorized(async () => null)).toBeNull();
    expect(session.state()).toEqual({ status: 'signed_out', reason: 'ended' });
  });

  it("authorized() for one account: another account's sign-in is never used", async () => {
    const { make } = setup();
    const session = make();
    await session.load();
    await session.signIn(SERVER, 'eno@example.com', 'right-password');
    const state = session.state();
    const me = state.status === 'signed_in' ? state.user.id : '';
    let called = 0;
    const call = async () => (called += 1);
    expect(await session.authorized(call, me)).toBe(1);
    expect(await session.authorized(call, randomUUID())).toBeNull();
    expect(called).toBe(1);
    expect(session.state().status).toBe('signed_in');
    // Someone else signed in while the first answer was on its way: no second try with their token.
    const slow = session.authorized(async () => {
      called += 1;
      await session.signOut();
      await session.signIn(SERVER, 'eno@example.com', 'right-password'); // (a new id each time, in this fake)
      return null;
    }, me);
    expect(await slow).toBeNull();
    expect(called).toBe(2);
  });

  it('a damaged stored session is discarded instead of crashing the app', async () => {
    const store = memoryStore();
    await store.set('fieldnotes.session.v1', '{"serverUrl": 42}');
    const session = createSession({ store, apiFor: () => fakeServer().api });
    await session.load();
    expect(session.state()).toEqual({ status: 'signed_out' });
    expect(await store.get('fieldnotes.session.v1')).toBeNull();
  });
});

describe('sign-in messages', () => {
  it('never confuse "nothing answered" with "the server said no", and name the server tried', () => {
    const offline = signInMessage({ ok: false, error: 'offline', serverUrl: SERVER });
    const wrong = signInMessage({ ok: false, error: 'invalid', serverUrl: SERVER });
    expect(offline.title).toBe("Can't reach the server");
    expect(offline.detail).toContain(`Nothing answered at ${SERVER}.`);
    expect(wrong.title).toBe('Wrong email or password');
    expect(wrong.detail).toBe(`The server at ${SERVER} answered, but didn't accept this email and password.`);
  });
});

describe('server addresses and the API client', () => {
  it('normalises what an enumerator types', () => {
    expect(normalizeServerUrl('192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
    expect(normalizeServerUrl(' https://fieldnotes.example.org/api/ ')).toBe('https://fieldnotes.example.org/api');
    for (const bad of ['', '   ', 'ftp://x', 'http://user:pw@host', 'http://host/?q=1', 'http://exa mple']) {
      expect(normalizeServerUrl(bad), bad).toBeNull();
    }
  });

  it('treats network failures and server errors (5xx) as offline, 401 as wrong password', async () => {
    const down = createApiClient(SERVER, async () => {
      throw new TypeError('Network request failed');
    });
    await expect(down.login('a@example.com', 'x')).rejects.toThrow(OfflineError);
    const busy = createApiClient(SERVER, async () => new Response('{}', { status: 503 }));
    await expect(busy.refresh('t')).rejects.toThrow(OfflineError);
    const wrong = createApiClient(SERVER, async () => new Response('{}', { status: 401 }));
    expect(await wrong.login('a@example.com', 'x')).toBe('invalid');
    // Only 401 is a wrong password; a malformed request says what went wrong.
    const malformed = createApiClient(SERVER, async () => new Response(JSON.stringify({ message: 'Validation failed' }), { status: 400 }));
    await expect(malformed.login('a@example.com', 'x')).rejects.toThrow('Validation failed');
    const limited = createApiClient(SERVER, async () => new Response('{}', { status: 429 }));
    expect(await limited.login('a@example.com', 'x')).toBe('rate_limited');
  });
});

describe('creating an account, then joining a project', () => {
  const details = { name: ' New Person ', email: ' new@example.com ', password: 'a-good-password' };

  it('creates the account, signs in, and remembers the server', async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    expect(await session.lastServer()).toBeNull();
    expect(await session.signUp('192.168.1.20:3000', details)).toEqual({ ok: true });
    expect(session.state()).toMatchObject({ status: 'signed_in', serverUrl: SERVER });
    // Sent trimmed; the server normalizes the email itself.
    expect(server.calls.join).toEqual([{ name: 'New Person', email: 'new@example.com', password: 'a-good-password' }]);

    await session.signOut();
    expect(await session.lastServer()).toBe(SERVER); // kept after signing out
  });

  it('checks the details on the phone first (nothing is sent)', async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    expect(await session.signUp(SERVER, { ...details, password: 'short' })).toMatchObject({
      ok: false,
      error: 'details',
      message: expect.stringMatching(/^Password: /),
    });
    expect(await session.signUp(SERVER, { ...details, email: 'nope' })).toMatchObject({ ok: false, error: 'details' });
    expect(await session.signUp('', details)).toEqual({ ok: false, error: 'bad_address' });
    expect(server.calls.join).toEqual([]);
  });

  it("explains the server's refusals and being offline", async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    const taken = await session.signUp(SERVER, { ...details, email: 'taken@example.com' });
    expect(signInMessage(taken as never).title).toBe('This email already has an account');

    server.goOffline();
    const offline = await session.signUp(SERVER, details);
    expect(signInMessage(offline as never).title).toBe("Can't reach the server");
    expect(session.state()).toEqual({ status: 'signed_out' });
  });

  it('joins a project with its code, typed any way; explains a wrong code and being offline', async () => {
    const { server, make } = setup();
    const session = make();
    await session.load();
    await session.signUp(SERVER, details);

    const joined = await session.joinProject(' k7mp-q2xr ');
    expect(joined).toMatchObject({ ok: true, project: { name: 'Water study', role: 'COLLECTOR' } });
    // Sent normalized, with the signed-in account's token.
    expect(server.calls.joinProject).toEqual([['access-1', 'K7MPQ2XR']]);

    expect(await session.joinProject('ZZZZ-ZZZZ')).toMatchObject({ ok: false, title: 'No project has this code' });
    expect(await session.joinProject('  ')).toMatchObject({ ok: false, title: 'Type the code' });
    server.goOffline();
    expect(await session.joinProject('K7MP-Q2XR')).toMatchObject({ ok: false, title: "Can't reach the server" });
    // Still signed in: none of that ends the session.
    expect(session.state()).toMatchObject({ status: 'signed_in' });
  });

  it('the API client reads the refusals by status', async () => {
    const reply = (status: number, message: string) =>
      createApiClient(SERVER, async () => new Response(JSON.stringify({ message }), { status }));
    const body = { name: 'N', email: 'n@example.com', password: 'a-good-password' };
    expect(await reply(409, 'exists').register(body)).toEqual({ refused: 'email_taken', message: 'exists' });
    expect(await reply(429, 'slow down').register(body)).toEqual({ refused: 'rate_limited', message: 'slow down' });
    await expect(reply(400, 'Validation failed').register(body)).rejects.toThrow('Validation failed');
    expect(await reply(404, 'No such code').joinProject('t', 'X')).toEqual({ refused: 'no_such_code', message: 'No such code' });
    expect(await reply(401, 'no').joinProject('t', 'X')).toBeNull();
  });
});
