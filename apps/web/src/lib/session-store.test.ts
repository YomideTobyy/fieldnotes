import { randomUUID } from 'node:crypto';
import type { AuthResponse } from '@fieldnotes/shared';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiClient } from './api';
import { createSessionStore } from './session-store';

// The session store against a real Redis (under a test-only key prefix) and a
// fake API that behaves like the real one: each refresh token works once.

const prefix = `fieldnotes-test-web-${randomUUID().slice(0, 8)}`;

function auth(n: number, expiresIn = 900): AuthResponse {
  return {
    accessToken: `access-${n}`,
    tokenType: 'Bearer',
    expiresIn,
    refreshToken: `refresh-${n}`,
    refreshExpiresIn: 30 * 24 * 3600,
    user: {
      id: randomUUID(),
      email: 'ada@example.com',
      name: 'Ada',
      isPlatformOwner: true,
      isActive: true,
      createdAt: new Date().toISOString(),
    } as AuthResponse['user'],
  };
}

/** Like the API: a refresh token works once; using it again ends everything. */
function fakeApi(delayMs = 50) {
  let issued = 1;
  const valid = new Set(['refresh-1']);
  const calls = { refresh: 0, logout: [] as string[], reuseDetected: false };
  const api: ApiClient = {
    login: async () => null,
    me: async () => null,
    register: async () => 'invalid',
    get: async () => null,
    send: async () => ({ status: 500, body: null }),
    download: async () => new Response(null, { status: 500 }),
    publicPost: async () => ({ status: 500, body: null }),
    recoveryOptions: async () => ({ email: false }),
    async refresh(token) {
      calls.refresh += 1;
      await new Promise((r) => setTimeout(r, delayMs));
      if (!valid.has(token)) {
        calls.reuseDetected = true;
        valid.clear();
        return null;
      }
      valid.delete(token);
      issued += 1;
      valid.add(`refresh-${issued}`);
      return auth(issued);
    },
    async logout(token) {
      calls.logout.push(token);
    },
  };
  return { api, calls };
}

describe('session store (real Redis)', () => {
  let redis: Redis;

  beforeAll(() => {
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
    expect(await redis.keys(`${prefix}:*`)).toEqual([]);
    await redis.quit();
  });

  it('keeps tokens server-side; the session id reveals nothing and is not stored as such', async () => {
    const { api } = fakeApi();
    const store = createSessionStore(redis, api, prefix);
    const id = await store.create(auth(1));

    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes
    expect(id).not.toContain('access');
    const keys = await redis.keys(`${prefix}:*`);
    expect(keys.some((k) => k.includes(id))).toBe(false); // only a hash of it
    expect(await store.accessToken(id)).toBe('access-1');
  });

  it('many requests needing a refresh at once: exactly one refresh, all get the new token', async () => {
    const { api, calls } = fakeApi(200);
    let clock = Date.now();
    const store = createSessionStore(redis, api, prefix, () => clock);
    const id = await store.create(auth(1));
    clock += 16 * 60 * 1000; // the 15-minute access token has expired

    const tokens = await Promise.all(Array.from({ length: 8 }, () => store.accessToken(id)));

    expect(tokens).toEqual(Array(8).fill('access-2'));
    expect(calls.refresh).toBe(1);
    expect(calls.reuseDetected).toBe(false);
  });

  it('two web servers (two store instances) still refresh only once', async () => {
    const { api, calls } = fakeApi(200);
    let clock = Date.now();
    const serverA = createSessionStore(redis, api, prefix, () => clock);
    const serverB = createSessionStore(redis, api, prefix, () => clock);
    const id = await serverA.create(auth(1));
    clock += 16 * 60 * 1000;

    const [a, b] = await Promise.all([serverA.accessToken(id), serverB.accessToken(id)]);
    expect([a, b]).toEqual(['access-2', 'access-2']);
    expect(calls.refresh).toBe(1);
  });

  it('a late request that saw the old token re-checks after locking, instead of refreshing again', async () => {
    const { api, calls } = fakeApi(100);
    let clock = Date.now();
    const serverA = createSessionStore(redis, api, prefix, () => clock);
    let aDone!: () => void;
    const aFinished = new Promise<void>((resolve) => (aDone = resolve));
    // Server B reads the (stale) session, then is held up just before taking
    // the lock until A has refreshed and released it: the narrow gap that a
    // second look after locking exists for.
    const slowRedis = new Proxy(redis, {
      get(target, prop) {
        const value = Reflect.get(target, prop);
        if (prop !== 'set' || typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          if (args.includes('NX')) await aFinished;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const serverB = createSessionStore(slowRedis, api, prefix, () => clock);
    const id = await serverA.create(auth(1));
    clock += 16 * 60 * 1000;

    const b = serverB.accessToken(id);
    const a = await serverA.accessToken(id);
    aDone();
    expect([a, await b]).toEqual(['access-2', 'access-2']);
    expect(calls.refresh).toBe(1);
  });

  it('a session the API has ended is removed here too (the API is not asked again)', async () => {
    const { api, calls } = fakeApi();
    let clock = Date.now();
    const store = createSessionStore(redis, api, prefix, () => clock);
    const id = await store.create({ ...auth(1), refreshToken: 'revoked-elsewhere' });
    clock += 16 * 60 * 1000;

    expect(await store.accessToken(id)).toBeNull();
    expect(await store.accessToken(id)).toBeNull();
    expect(calls.refresh).toBe(1);
  });

  it('signing out deletes the session and ends it at the API', async () => {
    const { api, calls } = fakeApi();
    const store = createSessionStore(redis, api, prefix);
    const id = await store.create(auth(1));

    await store.destroy(id);
    expect(calls.logout).toEqual(['refresh-1']);
    expect(await store.accessToken(id)).toBeNull();
    await store.destroy(id); // harmless twice
    expect(calls.logout).toEqual(['refresh-1']);
  });

  it('an unknown session id gets nothing', async () => {
    const store = createSessionStore(redis, fakeApi().api, prefix);
    expect(await store.accessToken('made-up-session-id')).toBeNull();
  });
});
