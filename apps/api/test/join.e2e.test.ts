import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  authResponseSchema,
  formatJoinCode,
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  joinCodeStatusSchema,
  type AuthResponse,
} from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UsersService } from '../src/users/users.service.js';
import { startApp } from './helpers.js';

// Sign-up in the mobile app with the join code an admin shares.

const password = 'a-good-password-1';

describe('sign-up with a join code (e2e)', () => {
  let app: NestExpressApplication;
  let admin: AuthResponse;

  const api = () => request(app.getHttpServer());
  const as = (auth: AuthResponse) => ({ Authorization: `Bearer ${auth.accessToken}` });
  const newEmail = () => `joiner-${randomUUID().slice(0, 8)}@example.com`;
  const join = (body: object) => api().post('/auth/join').send(body);

  async function currentCode(): Promise<string> {
    const res = await api().post('/join-code').set(as(admin)).expect(200);
    return joinCodeStatusSchema.parse(res.body).code!;
  }

  beforeAll(async () => {
    app = await startApp();
    const email = `admin-${randomUUID().slice(0, 8)}@example.com`;
    await app.get(UsersService).create({ email, password, name: 'Admin', role: 'ADMIN' });
    const res = await api().post('/auth/login').send({ email, password }).expect(200);
    admin = authResponseSchema.parse(res.body);
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  it('is off until an admin creates a code', async () => {
    const status = await api().get('/join-code').set(as(admin)).expect(200);
    expect(status.body).toEqual({ code: null, createdAt: null });
    const res = await join({ email: newEmail(), password, name: 'Too early', joinCode: 'ABCD-EFGH' }).expect(403);
    expect(res.body.message).toMatch(/Sign-up is turned off/);
  });

  it('creates a signed-in ENUMERATOR with the right code, typed any way', async () => {
    const code = await currentCode();
    expect(code).toMatch(new RegExp(`^[${JOIN_CODE_ALPHABET}]{${JOIN_CODE_LENGTH}}$`));

    const email = newEmail();
    const typed = ` ${formatJoinCode(code).toLowerCase()} `; // " k7mp-q2xr "
    const res = await join({ email: email.toUpperCase(), password, name: ' New Person ', joinCode: typed }).expect(201);
    const auth = authResponseSchema.parse(res.body);
    expect(auth.user).toMatchObject({ email, name: 'New Person', role: 'ENUMERATOR', isActive: true });

    // Signed in: the tokens work, and the phone can download forms.
    await api().get('/me').set(as(auth)).expect(200);
    await api().get('/sync/forms').set(as(auth)).expect(200);
    // And it is a normal account: it can log in, and admins see it.
    await api().post('/auth/login').send({ email, password }).expect(200);
    const users = await api().get('/users').set(as(admin)).expect(200);
    expect(users.body.map((u: { email: string }) => u.email)).toContain(email);
  });

  it('can never create an ADMIN', async () => {
    const code = await currentCode();
    const res = await join({ email: newEmail(), password, name: 'Sneaky', joinCode: code, role: 'ADMIN' });
    // The extra field is ignored; the account is an ENUMERATOR.
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('ENUMERATOR');
  });

  it('refuses a wrong code, and an old code once replaced', async () => {
    const old = await currentCode();
    const wrong = await join({ email: newEmail(), password, name: 'Guess', joinCode: 'ZZZZ-ZZZZ' }).expect(403);
    expect(wrong.body.message).toMatch(/join code isn't right/);

    const replaced = await currentCode();
    expect(replaced).not.toBe(old);
    await join({ email: newEmail(), password, name: 'Old code', joinCode: old }).expect(403);
    await join({ email: newEmail(), password, name: 'New code', joinCode: replaced }).expect(201);
  });

  it('turning sign-up off stops new accounts but keeps existing ones', async () => {
    const code = await currentCode();
    const email = newEmail();
    await join({ email, password, name: 'Before', joinCode: code }).expect(201);

    await api().delete('/join-code').set(as(admin)).expect(204);
    expect((await api().get('/join-code').set(as(admin)).expect(200)).body.code).toBeNull();
    await join({ email: newEmail(), password, name: 'After', joinCode: code }).expect(403);
    await api().post('/auth/login').send({ email, password }).expect(200);
  });

  it('refuses an email that already has an account', async () => {
    const code = await currentCode();
    const email = newEmail();
    await join({ email, password, name: 'First', joinCode: code }).expect(201);
    const res = await join({ email, password: 'another-password', name: 'Second', joinCode: code }).expect(409);
    expect(res.body.message).toMatch(/already exists/);
  });

  it('checks the details like any new account', async () => {
    const code = await currentCode();
    await join({ email: 'not-an-email', password, name: 'X', joinCode: code }).expect(400);
    await join({ email: newEmail(), password: 'short', name: 'X', joinCode: code }).expect(400);
    await join({ email: newEmail(), password, name: '   ', joinCode: code }).expect(400);
    await join({ email: newEmail(), password, name: 'X', joinCode: '  ' }).expect(400);
  });

  it('limits attempts per IP, so codes cannot be guessed', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () => join({ email: newEmail(), password, name: 'Guess', joinCode: 'ZZZZZZZZ' })),
    );
    const statuses = attempts.map((r) => r.status);
    expect(statuses.filter((s) => s === 403)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
  });

  it('the join-code routes are ADMIN only', async () => {
    const code = await currentCode();
    const enumerator = authResponseSchema.parse(
      (await join({ email: newEmail(), password, name: 'E', joinCode: code }).expect(201)).body,
    );
    await api().get('/join-code').set(as(enumerator)).expect(403);
    await api().post('/join-code').set(as(enumerator)).expect(403);
    await api().delete('/join-code').set(as(enumerator)).expect(403);
    await api().get('/join-code').expect(401);
  });

  it('only one code exists at a time (database rule)', async () => {
    const prisma = app.get(PrismaService);
    await currentCode();
    await expect(
      prisma.joinCode.create({ data: { id: 2, code: 'ABCDEFGH', createdById: admin.user.id } }),
    ).rejects.toThrow();
    await expect(
      prisma.joinCode.update({ where: { id: 1 }, data: { code: 'abc' } }),
    ).rejects.toThrow();
  });
});
