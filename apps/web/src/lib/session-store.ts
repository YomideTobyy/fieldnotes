import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthResponse } from '@fieldnotes/shared';
import type { Redis } from 'ioredis';
import type { ApiClient } from './api';

// Server-side sessions for the dashboard.
//
// The browser holds only a random session id (in an httpOnly cookie). The
// API's access and refresh tokens stay here, in Redis, so no script in a page
// can ever read them.
//
// Refreshing is the delicate part. The API's refresh tokens work once: a
// second use ends the whole session (it looks like a stolen token). A browser
// easily sends several requests at once (two tabs, prefetched links), and each
// may find the access token expired. So refreshing takes a lock in Redis:
// one request refreshes, the others wait and then use the new token. This
// works across several web servers too, because the lock is in Redis.

interface StoredSession {
  accessToken: string;
  /** ms since 1970 */
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

/** Refresh when the access token has less than this left. */
const REFRESH_MARGIN_MS = 30_000;
/** Longest a refresh may hold the lock (then another request may take over). */
const LOCK_MS = 15_000;
/** How long a waiting request waits for another one's refresh. */
const WAIT_MS = 15_000;
const POLL_MS = 50;

export interface SessionStore {
  /** Stores a new login; returns the session id for the cookie. */
  create(auth: AuthResponse): Promise<string>;
  /**
   * A valid access token for the session, refreshed first if needed.
   * null if there is no such session or it has ended (the caller logs out).
   */
  /** clientIp: the visitor's address, passed on if a refresh is needed (rate limits). */
  accessToken(sessionId: string, clientIp?: string | null): Promise<string | null>;
  /** Ends the session here and at the API. */
  destroy(sessionId: string): Promise<void>;
}

export function createSessionStore(redis: Redis, api: ApiClient, prefix: string, now = () => Date.now()): SessionStore {
  // Only a hash of the id is used as the key: someone reading Redis can't
  // turn what they see into a working cookie.
  const keyOf = (sessionId: string) => `${prefix}:${createHash('sha256').update(sessionId).digest('base64url')}`;

  function toStored(auth: AuthResponse): StoredSession {
    const t = now();
    return {
      accessToken: auth.accessToken,
      accessExpiresAt: t + auth.expiresIn * 1000,
      refreshToken: auth.refreshToken,
      refreshExpiresAt: t + auth.refreshExpiresIn * 1000,
    };
  }

  async function save(key: string, session: StoredSession) {
    const ttl = Math.max(1, session.refreshExpiresAt - now());
    await redis.set(key, JSON.stringify(session), 'PX', ttl);
  }

  async function load(key: string): Promise<StoredSession | null> {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  }

  const fresh = (s: StoredSession) => s.accessExpiresAt - now() > REFRESH_MARGIN_MS;

  /** Deletes the lock only if it is still ours (it may have expired and been retaken). */
  async function unlock(lockKey: string, token: string) {
    await redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      lockKey,
      token,
    );
  }

  return {
    async create(auth) {
      const sessionId = randomBytes(32).toString('base64url');
      await save(keyOf(sessionId), toStored(auth));
      return sessionId;
    },

    async accessToken(sessionId, clientIp) {
      const key = keyOf(sessionId);
      const lockKey = `${key}:refreshing`;
      const deadline = now() + WAIT_MS;
      for (;;) {
        const session = await load(key);
        if (!session) return null;
        if (fresh(session)) return session.accessToken;

        const token = randomUUID();
        const locked = await redis.set(lockKey, token, 'PX', LOCK_MS, 'NX');
        if (locked === 'OK') {
          try {
            // Someone may have refreshed between our read and our lock.
            const current = await load(key);
            if (!current) return null;
            if (fresh(current)) return current.accessToken;
            const auth = await api.refresh(current.refreshToken, clientIp);
            if (!auth) {
              // The session ended at the API (logout elsewhere, deactivated,
              // password reset, expired...): end it here too.
              await redis.del(key);
              return null;
            }
            const next = toStored(auth);
            await save(key, next);
            return next.accessToken;
          } finally {
            await unlock(lockKey, token);
          }
        }
        if (now() > deadline) {
          throw new Error('Timed out waiting for the session to be refreshed.');
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    },

    async destroy(sessionId) {
      const key = keyOf(sessionId);
      const session = await load(key);
      await redis.del(key);
      if (session) {
        await api.logout(session.refreshToken).catch(() => undefined);
      }
    },
  };
}
