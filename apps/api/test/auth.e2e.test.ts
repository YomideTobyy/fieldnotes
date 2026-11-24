import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authResponseSchema, meResponseSchema, publicUserSchema } from '@fieldnotes/shared';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { startApp } from './helpers.js';

// The tests in this file run in order and build on each other:
// register an admin -> log in -> create an enumerator -> check what each may do.

const admin = {
  email: 'Ada.Admin@Example.com',
  password: 'admin-password-123',
  name: 'Ada Admin',
};
const enumerator = {
  email: 'enu.merator@example.com',
  password: 'enumerator-password-123',
  name: 'Eno Enumerator',
};

/** Fails the test if any password hash appears anywhere in a response. */
function expectNoPasswordHash(body: unknown) {
  const text = JSON.stringify(body);
  expect(text).not.toContain('passwordHash');
  expect(text).not.toContain('$argon2');
}

describe('auth (e2e)', () => {
  let app: NestExpressApplication;
  let adminId: string;
  let adminToken: string;
  let enumeratorToken: string;

  beforeAll(async () => {
    app = await startApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  describe('POST /auth/register', () => {
    it('creates the first account as the platform owner and returns a token', async () => {
      const res = await api().post('/auth/register').send(admin).expect(201);

      const body = authResponseSchema.parse(res.body);
      expect(body.user.isPlatformOwner).toBe(true);
      expect(body.user.email).toBe('ada.admin@example.com'); // trimmed + lower-cased
      expectNoPasswordHash(res.body);
      adminId = body.user.id;
      adminToken = body.accessToken;
    });

    it('lets anyone else create an account too, as a plain account (no platform role)', async () => {
      const res = await api()
        .post('/auth/register')
        .send({ email: 'second@example.com', password: 'another-password', name: 'Second', isPlatformOwner: true })
        .expect(201);
      expect(authResponseSchema.parse(res.body).user.isPlatformOwner).toBe(false);
    });

    it('refuses an email that already has an account', async () => {
      await api()
        .post('/auth/register')
        .send({ email: 'SECOND@example.com', password: 'another-password', name: 'Again' })
        .expect(409);
    });
  });

  describe('POST /auth/login', () => {
    it('succeeds with the right password, whatever the email case', async () => {
      const res = await api()
        .post('/auth/login')
        .send({ email: '  ADA.ADMIN@example.com ', password: admin.password })
        .expect(200);

      const body = authResponseSchema.parse(res.body);
      expect(body.user.email).toBe('ada.admin@example.com');
      expectNoPasswordHash(res.body);
    });

    it('fails with a generic 401 for a wrong password', async () => {
      const res = await api()
        .post('/auth/login')
        .send({ email: admin.email, password: 'not-the-password' })
        .expect(401);

      expect(res.body.message).toBe('Invalid email or password');
    });

    it('fails with the exact same 401 for an unknown email', async () => {
      const wrongPassword = await api()
        .post('/auth/login')
        .send({ email: admin.email, password: 'not-the-password' });
      const unknownEmail = await api()
        .post('/auth/login')
        .send({ email: 'nobody@example.com', password: 'not-the-password' });

      expect(unknownEmail.status).toBe(401);
      expect(unknownEmail.body).toEqual(wrongPassword.body);
    });
  });

  describe('GET /me', () => {
    it('returns the current user (without passwordHash) for a valid token', async () => {
      const res = await api()
        .get('/me')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const me = meResponseSchema.strict().parse(res.body); // strict: no extra fields allowed
      expect(me.email).toBe('ada.admin@example.com');
      expect(me.isPlatformOwner).toBe(true);
      expect(me.canCreateProjects).toBe(true);
      expectNoPasswordHash(res.body);
    });

    it('returns 401 without a token', async () => {
      await api().get('/me').expect(401);
    });

    it('returns 401 for a token that has been tampered with', async () => {
      const [header, payload] = adminToken.split('.');
      await api()
        .get('/me')
        .set('Authorization', `Bearer ${header}.${payload}.forged-signature`)
        .expect(401);
    });
  });

  describe('POST /users', () => {
    it('lets the platform owner create an account', async () => {
      const res = await api()
        .post('/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(enumerator)
        .expect(201);

      const created = publicUserSchema.strict().parse(res.body);
      expect(created.isPlatformOwner).toBe(false);
      expect(created.email).toBe(enumerator.email);
    });

    it('lets the new account log in', async () => {
      const res = await api()
        .post('/auth/login')
        .send({ email: enumerator.email, password: enumerator.password })
        .expect(200);

      const body = authResponseSchema.parse(res.body);
      expect(body.user.isPlatformOwner).toBe(false);
      enumeratorToken = body.accessToken;
    });

    it('returns 403 when anyone else tries to create an account there', async () => {
      await api()
        .post('/users')
        .set('Authorization', `Bearer ${enumeratorToken}`)
        .send({ email: 'x@example.com', password: 'whatever-pass', name: 'X' })
        .expect(403);
    });

    it('returns 401 without a token, before looking at the body', async () => {
      await api().post('/users').send({ invalid: true }).expect(401);
    });
  });

  describe('GET /admin/ping', () => {
    it('returns 403 for anyone but the platform owner', async () => {
      await api()
        .get('/admin/ping')
        .set('Authorization', `Bearer ${enumeratorToken}`)
        .expect(403);
    });

    it('returns 200 for the platform owner', async () => {
      const res = await api()
        .get('/admin/ping')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(res.body).toEqual({ status: 'ok', message: 'pong' });
    });

    it('returns 401 without a token', async () => {
      await api().get('/admin/ping').expect(401);
    });
  });

  describe('JwtAuthGuard', () => {
    it('leaves @Public() routes open', async () => {
      await api().get('/health').expect(200);
    });

    it('rejects an expired token', async () => {
      // A real, active session: expiry is the only thing wrong with this token.
      const { sid } = JSON.parse(Buffer.from(adminToken.split('.')[1], 'base64url').toString());
      const expired = await app
        .get(JwtService)
        .signAsync({ sub: adminId, sid }, { expiresIn: -10 });

      await api().get('/me').set('Authorization', `Bearer ${expired}`).expect(401);
    });

    it('reads the platform-owner flag from the database on every request, not from the token', async () => {
      const prisma = app.get(PrismaService);
      // The same token, before and after a change in the database.
      await prisma.user.update({
        where: { email: enumerator.email },
        data: { isPlatformOwner: true },
      });
      await api()
        .get('/admin/ping')
        .set('Authorization', `Bearer ${enumeratorToken}`)
        .expect(200);

      await prisma.user.update({
        where: { email: enumerator.email },
        data: { isPlatformOwner: false },
      });
      await api()
        .get('/admin/ping')
        .set('Authorization', `Bearer ${enumeratorToken}`)
        .expect(403);
    });

    it('rejects a valid token once its user no longer exists', async () => {
      const prisma = app.get(PrismaService);
      await prisma.user.delete({ where: { email: enumerator.email } });

      await api()
        .get('/me')
        .set('Authorization', `Bearer ${enumeratorToken}`)
        .expect(401);
    });
  });
});
