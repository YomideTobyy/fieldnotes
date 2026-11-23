import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ipBucket } from '../src/auth/client-ip.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { validateEnv } from '../src/config/env.js';
import { UsersService } from '../src/users/users.service.js';
import { startApp } from './helpers.js';

const email = 'limited@example.com';
const password = 'correct-password-1';

describe('hardening (e2e)', () => {
  let app: NestExpressApplication;
  const api = () => request(app.getHttpServer());
  const login = (body: { email: string; password: string }) => api().post('/auth/login').send(body);

  beforeAll(async () => {
    app = await startApp();
    await app.get(UsersService).create({ email, password, name: 'Limited', role: 'ENUMERATOR' });
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  // -------------------------------------------------------------------------
  describe('rate limits (defaults: 15-minute window)', () => {
    it('locks an email after 10 failed logins, even for the right password', async () => {
      for (let i = 0; i < 10; i++) {
        await login({ email, password: 'wrong-password' }).expect(401);
      }
      const locked = await login({ email, password }).expect(429);
      expect(locked.body.message).toMatch(/^Too many failed logins for this account\. Try again in \d+ seconds\.$/);
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

      // Another account from the same network is unaffected.
      await login({ email: 'someone.else@example.com', password: 'whatever' }).expect(401);
    });

    it('treats an unknown email exactly like a real one (reveals nothing)', async () => {
      for (let i = 0; i < 10; i++) {
        await login({ email: 'nobody@example.com', password: 'wrong-password' }).expect(401);
      }
      await login({ email: 'nobody@example.com', password: 'wrong-password' }).expect(429);
    });

    it('a successful login does not count against the email', async () => {
      for (let i = 0; i < 12; i++) {
        await login({ email, password }).expect(200);
      }
    });

    it('limits login attempts per IP (30 per window), whatever the email', async () => {
      for (let i = 0; i < 30; i++) {
        await login({ email: `ip-${i}@example.com`, password: 'wrong-password' }).expect(401);
      }
      const blocked = await login({ email, password }).expect(429);
      expect(blocked.body.message).toMatch(/^Too many login attempts\./);
    });

    it('limits token refreshes per IP (60 per window)', async () => {
      for (let i = 0; i < 60; i++) {
        await api().post('/auth/refresh').send({ refreshToken: `bogus-${i}` }).expect(401);
      }
      await api().post('/auth/refresh').send({ refreshToken: 'bogus' }).expect(429);
    });

    it('parallel guesses get no more tries than one-at-a-time ones', async () => {
      // All 30 arrive before any password check finishes. Each attempt is
      // counted on arrival, so exactly 10 are checked and 20 refused.
      const results = await Promise.all(
        Array.from({ length: 30 }, () => login({ email, password: 'wrong-password' })),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 401)).toHaveLength(10);
      expect(statuses.filter((s) => s === 429)).toHaveLength(20);
    });
  });

  // -------------------------------------------------------------------------
  // Behind a proxy (TRUST_PROXY=1), X-Forwarded-For carries the client IP, so
  // these tests can play several clients from one machine.
  describe('rate limits with several client IPs (TRUST_PROXY=1)', () => {
    // (Braces: a function returned from a hook would be run as its cleanup.)
    beforeAll(() => {
      app.set('trust proxy', 1);
    });
    afterAll(() => {
      app.set('trust proxy', false);
    });

    const from = (ip: string, body: { email: string; password: string }) =>
      login(body).set('X-Forwarded-For', ip);

    it('a guesser locked out on one IP does not lock out the real user elsewhere', async () => {
      for (let i = 0; i < 10; i++) {
        await from('203.0.113.66', { email, password: 'wrong-password' }).expect(401);
      }
      await from('203.0.113.66', { email, password }).expect(429);
      await from('198.51.100.7', { email, password }).expect(200);
    });

    it('guesses spread over many IPs still hit a ceiling of 50 per email', async () => {
      for (let n = 1; n <= 5; n++) {
        for (let i = 0; i < 10; i++) {
          await from(`203.0.113.${n}`, { email, password: 'wrong-password' }).expect(401);
        }
      }
      const locked = await from('198.51.100.7', { email, password }).expect(429);
      expect(locked.body.message).toMatch(/^Too many failed logins for this account\./);
    });

    it('counts IPv6 clients per /64 network, and IPv4-mapped addresses as IPv4', async () => {
      for (let i = 0; i < 30; i++) {
        // A different address each time, all inside 2001:db8:1:2::/64.
        await from(`2001:db8:1:2::${(i + 1).toString(16)}`, {
          email: `v6-${i}@example.com`,
          password: 'wrong-password',
        }).expect(401);
      }
      await from('2001:db8:1:2:ffff::1', { email, password }).expect(429);
      await from('2001:db8:1:3::1', { email, password }).expect(200); // another /64

      for (let i = 0; i < 30; i++) {
        await from('203.0.113.200', { email: `v4-${i}@example.com`, password: 'x-wrong' }).expect(401);
      }
      await from('::ffff:203.0.113.200', { email, password }).expect(429);
    });
  });

  // -------------------------------------------------------------------------
  describe('rate-limit building blocks', () => {
    it('ipBucket: IPv4 as is, mapped IPv4 unwrapped, IPv6 by /64, junk shared', () => {
      expect(ipBucket('203.0.113.9')).toBe('203.0.113.9');
      expect(ipBucket('::ffff:203.0.113.9')).toBe('203.0.113.9');
      expect(ipBucket('::FFFF:cb00:7109')).toBe('203.0.113.9');
      expect(ipBucket('2001:db8:1:2::abcd')).toBe('2001:db8:1:2::/64');
      expect(ipBucket('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
      expect(ipBucket('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
      expect(ipBucket('::1')).toBe('0:0:0:0::/64');
      expect(ipBucket('not-an-ip-' + 'Z'.repeat(8000))).toBe('not-an-ip');
      expect(ipBucket(undefined)).toBe('unknown');
    });

    it('the limiter keeps at most maxEntries counters, forgetting the oldest', () => {
      const limiter = new RateLimiter();
      limiter.onModuleDestroy();
      limiter.maxEntries = 3;
      for (const key of ['a', 'b', 'c', 'd', 'e']) {
        limiter.consume(key, 1, 60_000, 'Too many.');
      }
      expect(limiter.size).toBe(3);
      // "a" was forgotten (fresh window), "e" is still counted (over its limit).
      expect(() => limiter.consume('a', 1, 60_000, 'Too many.')).not.toThrow();
      expect(() => limiter.consume('e', 1, 60_000, 'Too many.')).toThrow(/Too many/);
    });
  });

  // -------------------------------------------------------------------------
  describe('CORS (CORS_ORIGINS=http://localhost:5173 in the tests)', () => {
    it('allows a listed origin, including preflight requests', async () => {
      const preflight = await api()
        .options('/forms')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type')
        .expect(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const res = await api().get('/health').set('Origin', 'http://localhost:5173').expect(200);
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('gives no CORS permission to any other origin', async () => {
      const res = await api().get('/health').set('Origin', 'https://evil.example').expect(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  describe('environment validation at startup', () => {
    const valid = {
      DATABASE_URL: 'postgresql://fieldnotes:s3cret-pass@127.0.0.1:5432/fieldnotes',
      JWT_SECRET: 'x'.repeat(40),
      REDIS_URL: 'redis://127.0.0.1:6379',
    };

    it('fills in defaults and parses lists and numbers', () => {
      const env = validateEnv({ ...valid, CORS_ORIGINS: 'http://localhost:5173, https://admin.example.org', API_PORT: '' });
      expect(env).toMatchObject({
        API_PORT: 3000,
        ACCESS_TOKEN_TTL_SECONDS: 900,
        REFRESH_TOKEN_TTL_DAYS: 30,
        CORS_ORIGINS: ['http://localhost:5173', 'https://admin.example.org'],
        TRUST_PROXY: false,
        LOGIN_LIMIT_PER_IP: 30,
        QUEUE_PREFIX: 'bull',
      });
      // A relative EXPORTS_DIR is taken from the repository root.
      expect(env.EXPORTS_DIR.replaceAll('\\', '/')).toMatch(/\/storage\/exports$/);
      expect(validateEnv({ ...valid, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
      expect(validateEnv({ ...valid, TRUST_PROXY: '10.0.0.0/8' }).TRUST_PROXY).toBe('10.0.0.0/8');
    });

    it('refuses TRUST_PROXY=true, which would let clients pick their own IP', () => {
      for (const value of ['true', 'TRUE', ' true ']) {
        expect(() => validateEnv({ ...valid, TRUST_PROXY: value })).toThrow(
          /TRUST_PROXY: "true" would let any client choose its own IP/,
        );
      }
    });

    it('lists every problem clearly, without printing secret values', () => {
      let message = '';
      try {
        validateEnv({
          DATABASE_URL: 'mysql://user:hunter2@db/x',
          JWT_SECRET: 'too-short-secret',
          API_PORT: 'eighty',
          CORS_ORIGINS: 'https://admin.example.org/',
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('Invalid environment configuration');
      expect(message).toContain('DATABASE_URL: Must be a postgresql:// URL');
      expect(message).toContain('JWT_SECRET: Must be at least 32 characters');
      expect(message).toContain('API_PORT: Must be a whole number');
      expect(message).toContain('CORS_ORIGINS');
      expect(message).not.toContain('hunter2');
      expect(message).not.toContain('too-short-secret');
    });

    it('reports a missing variable', () => {
      expect(() => validateEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(
        /JWT_SECRET: Required/,
      );
    });
  });
});
