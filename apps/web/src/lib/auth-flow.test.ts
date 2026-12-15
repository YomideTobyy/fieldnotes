import { randomUUID } from 'node:crypto';
import type { AuthResponse } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import { ApiUnavailableError, createApiClient, type ApiClient } from './api';
import { isSameOrigin, loginMessage, loginPageUrl, safeNextPath, sessionCookieOptions, signIn, signUp } from './auth-flow';
import type { SessionStore } from './session-store';

const user = (isPlatformOwner = false) =>
  ({ id: randomUUID(), email: 'a@example.com', name: 'A', isPlatformOwner, isActive: true, createdAt: new Date().toISOString() }) as AuthResponse['user'];

function deps(login: ApiClient['login']) {
  const loggedOut: string[] = [];
  const created: AuthResponse[] = [];
  const api: ApiClient = {
    login,
    refresh: async () => null,
    logout: async (t) => {
      loggedOut.push(t);
    },
    me: async () => null,
    register: async () => 'invalid',
    get: async () => null,
    send: async () => ({ status: 500, body: null }),
    download: async () => new Response(null, { status: 500 }),
    publicPost: async () => ({ status: 500, body: null }),
    recoveryOptions: async () => ({ email: false }),
  };
  const store: SessionStore = {
    create: async (a) => {
      created.push(a);
      return 'new-session-id';
    },
    accessToken: async () => null,
    destroy: async () => undefined,
  };
  return { api, store, loggedOut, created };
}

const response = (isPlatformOwner = false): AuthResponse => ({
  accessToken: 'a',
  tokenType: 'Bearer',
  expiresIn: 900,
  refreshToken: 'r',
  refreshExpiresIn: 100,
  user: user(isPlatformOwner),
});

describe('signing in', () => {
  it('any account gets a session and goes where it wanted (projects decide what it sees)', async () => {
    const d = deps(async () => response());
    const outcome = await signIn({ email: ' Ada@Example.com ', password: 'pw', next: '/forms?x=1' }, d);
    expect(outcome).toEqual({ ok: true, sessionId: 'new-session-id', next: '/forms?x=1' });
    expect(d.created).toHaveLength(1);
  });

  it('the platform owner signs in the same way', async () => {
    const d = deps(async () => response(true));
    const outcome = await signIn({ email: 'p@example.com', password: 'pw', next: '/' }, d);
    expect(outcome).toMatchObject({ ok: true });
    expect(d.loggedOut).toEqual([]);
  });

  it('wrong password, too many attempts, API down, malformed input', async () => {
    expect(await signIn({ email: 'a@example.com', password: 'x', next: '/' }, deps(async () => null))).toMatchObject({ ok: false, error: 'invalid' });
    expect(await signIn({ email: 'a@example.com', password: 'x', next: '/' }, deps(async () => 'rate_limited'))).toMatchObject({ ok: false, error: 'rate_limited' });
    const down = deps(async () => {
      throw new ApiUnavailableError('down');
    });
    expect(await signIn({ email: 'a@example.com', password: 'x', next: '/' }, down)).toMatchObject({ ok: false, error: 'unavailable' });
    let called = false;
    const malformed = deps(async () => {
      called = true;
      return null;
    });
    expect(await signIn({ email: 'not-an-email', password: null, next: '/' }, malformed)).toMatchObject({ ok: false, error: 'invalid' });
    expect(called).toBe(false);
  });
});

describe('safety checks', () => {
  it('safeNextPath allows only paths on this site', () => {
    expect(safeNextPath('/forms/1?tab=versions')).toBe('/forms/1?tab=versions');
    for (const evil of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', 'forms', '', null, 42]) {
      expect(safeNextPath(evil), String(evil)).toBe('/');
    }
  });

  it('isSameOrigin accepts only posts from this site', () => {
    const h = (entries: Record<string, string>) => new Headers(entries);
    expect(isSameOrigin(h({ origin: 'http://localhost:3001', host: 'localhost:3001' }))).toBe(true);
    expect(isSameOrigin(h({ origin: 'https://admin.example.org', host: 'internal:3001', 'x-forwarded-host': 'admin.example.org' }))).toBe(true);
    expect(isSameOrigin(h({ origin: 'https://evil.example', host: 'localhost:3001' }))).toBe(false);
    expect(isSameOrigin(h({ host: 'localhost:3001' }))).toBe(false); // no Origin at all
    expect(isSameOrigin(h({ origin: 'null', host: 'localhost:3001' }))).toBe(false);
  });

  it('the session cookie cannot be read by scripts or sent by other sites', () => {
    expect(sessionCookieOptions(true)).toEqual({ httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 2_592_000 });
  });

  it('only known error codes become messages', () => {
    expect(loginMessage('invalid')).toBe('Wrong email or password.');
    expect(loginMessage('<script>alert(1)</script>')).toBeNull();
    expect(loginMessage('constructor')).toBeNull();
    expect(loginMessage(['invalid'])).toBeNull();
    expect(loginPageUrl('invalid', '/forms')).toBe('/login?error=invalid&next=%2Fforms');
  });
});

describe('API client (fake network)', () => {
  const fake = (status: number, body: unknown) =>
    createApiClient('http://api.test', async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  it('maps answers: 401 -> null, 429 -> rate_limited, 5xx and network errors -> ApiUnavailableError', async () => {
    expect(await fake(401, {}).login('a@example.com', 'x')).toBeNull();
    expect(await fake(429, {}).login('a@example.com', 'x')).toBe('rate_limited');
    expect(await fake(401, {}).me('t')).toBeNull();
    await expect(fake(503, {}).me('t')).rejects.toThrow(ApiUnavailableError);
    const unreachable = createApiClient('http://api.test', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(unreachable.me('t')).rejects.toThrow(/not reachable/);
  });

  it('sends the access token as a Bearer header, never caching', async () => {
    let seen: RequestInit | undefined;
    const client = createApiClient('http://api.test/', async (_url, init) => {
      seen = init;
      return new Response('[]', { status: 200 });
    });
    await client.get('/forms', 'tok');
    expect(new Headers(seen?.headers).get('authorization')).toBe('Bearer tok');
    expect(seen?.cache).toBe('no-store');
  });
});

describe('creating an account', () => {
  function withRegister(register: ApiClient['register']) {
    const d = deps(async () => null);
    d.api.register = register;
    return d;
  }
  const form = { email: ' New@Example.com ', password: 'a-good-password', name: ' New ' };

  it('creates the account and signs it in (it belongs to no project yet)', async () => {
    const sent: unknown[] = [];
    const d = withRegister(async (input) => {
      sent.push(input);
      return response();
    });
    expect(await signUp(form, d)).toEqual({ ok: true, sessionId: 'new-session-id', next: '/' });
    expect(sent).toEqual([{ email: 'new@example.com', password: 'a-good-password', name: 'New' }]);
  });

  it('explains a taken email, too many attempts, bad details and an unreachable server', async () => {
    expect(await signUp(form, withRegister(async () => 'email_taken'))).toMatchObject({ ok: false, error: 'email_taken' });
    expect(await signUp(form, withRegister(async () => 'rate_limited'))).toMatchObject({ ok: false, error: 'rate_limited' });
    const unused = withRegister(async () => response());
    expect(await signUp({ ...form, password: 'short' }, unused)).toMatchObject({ ok: false, error: 'details' });
    expect(unused.created).toEqual([]);
    const down = withRegister(async () => {
      throw new ApiUnavailableError('down');
    });
    expect(await signUp(form, down)).toMatchObject({ ok: false, error: 'unavailable' });
    expect(loginMessage('email_taken')).toMatch(/already exists/);
  });
});
