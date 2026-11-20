import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
      });
      expect(validateEnv({ ...valid, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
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
