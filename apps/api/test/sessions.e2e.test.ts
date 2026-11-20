import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { authResponseSchema, type AuthResponse } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UsersService } from '../src/users/users.service.js';
import { startApp } from './helpers.js';

const email = 'field.worker@example.com';
const password = 'field-worker-password';

describe('sessions and refresh tokens (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const api = () => request(app.getHttpServer());

  async function login(): Promise<AuthResponse> {
    const res = await api().post('/auth/login').send({ email, password }).expect(200);
    return authResponseSchema.parse(res.body);
  }
  const refresh = (refreshToken: string) => api().post('/auth/refresh').send({ refreshToken });
  const me = (accessToken: string) => api().get('/me').set('Authorization', `Bearer ${accessToken}`);
  const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    await app.get(UsersService).create({ email, password, name: 'Field Worker', role: 'ENUMERATOR' });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('login returns a 15-minute access token and a 30-day refresh token', async () => {
    const auth = await login();

    expect(auth.expiresIn).toBe(15 * 60);
    expect(auth.refreshExpiresIn).toBe(30 * 24 * 60 * 60);
    const { iat, exp, sid } = claims(auth.accessToken);
    expect(exp - iat).toBe(15 * 60);
    expect(typeof sid).toBe('string');
    await me(auth.accessToken).expect(200);
  });

  it('stores refresh tokens only as hashes', async () => {
    const auth = await login();
    const sha256 = createHash('sha256').update(auth.refreshToken).digest('hex');

    expect(await prisma.refreshToken.count({ where: { tokenHash: sha256 } })).toBe(1);
    expect(await prisma.refreshToken.count({ where: { tokenHash: auth.refreshToken } })).toBe(0);
  });

  it('refresh rotates: a new pair every time, in the same session', async () => {
    const first = await login();
    const second = authResponseSchema.parse((await refresh(first.refreshToken).expect(200)).body);
    const third = authResponseSchema.parse((await refresh(second.refreshToken).expect(200)).body);

    expect(new Set([first.refreshToken, second.refreshToken, third.refreshToken]).size).toBe(3);
    expect(claims(third.accessToken).sid).toBe(claims(first.accessToken).sid);
    await me(third.accessToken).expect(200);
  });

  it('detects reuse of an old refresh token and revokes the whole session', async () => {
    const first = await login();
    const second = authResponseSchema.parse((await refresh(first.refreshToken).expect(200)).body);

    // Someone presents the already-used first token again (e.g. a stolen copy).
    const reuse = await refresh(first.refreshToken).expect(401);
    expect(reuse.body.message).toBe('Invalid or expired refresh token');

    // The session is gone: the newest refresh token and the access tokens too.
    await refresh(second.refreshToken).expect(401);
    await me(second.accessToken).expect(401);
    const session = await prisma.session.findUniqueOrThrow({ where: { id: claims(first.accessToken).sid } });
    expect(session.revokedReason).toBe('reuse_detected');
  });

  it('treats two simultaneous refreshes with one token as reuse (only one can win)', async () => {
    const auth = await login();
    const tokenHash = createHash('sha256').update(auth.refreshToken).digest('hex');

    // Lock the token's row for a moment, so both requests really overlap: both
    // read it as unused, then both try to claim it once the lock is released.
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const locked = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "RefreshToken" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
      await released;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const racing = Promise.all([refresh(auth.refreshToken), refresh(auth.refreshToken)]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await locked;
    const [a, b] = await racing;

    expect([a.status, b.status].sort()).toEqual([200, 401]);
    // The loser's attempt counts as reuse, so even the winner's new tokens are revoked.
    const winner = a.status === 200 ? a : b;
    await refresh(winner.body.refreshToken).expect(401);
  });

  it('logout ends the session: refresh and access tokens stop working at once', async () => {
    const auth = await login();
    const other = await login(); // another device, its own session

    await api().post('/auth/logout').send({ refreshToken: auth.refreshToken }).expect(204);

    await refresh(auth.refreshToken).expect(401);
    await me(auth.accessToken).expect(401);
    // The other session is untouched.
    await me(other.accessToken).expect(200);
    await refresh(other.refreshToken).expect(200);
  });

  it('logout answers 204 even for an unknown token (it reveals nothing)', async () => {
    await api().post('/auth/logout').send({ refreshToken: 'not-a-real-token' }).expect(204);
  });

  it('rejects an expired refresh token', async () => {
    const auth = await login();
    const tokenHash = createHash('sha256').update(auth.refreshToken).digest('hex');
    await prisma.refreshToken.update({ where: { tokenHash }, data: { expiresAt: new Date(Date.now() - 1000) } });

    await refresh(auth.refreshToken).expect(401);
  });

  it('rejects unknown, malformed and missing refresh tokens', async () => {
    await refresh('x'.repeat(43)).expect(401);
    await api().post('/auth/refresh').send({}).expect(400);
    await api().post('/auth/refresh').send({ refreshToken: 'a', extra: 1 }).expect(400);
  });

  it('rejects an access token whose session id is missing or forged', async () => {
    const auth = await login();
    const { sid: _sid, ...withoutSid } = claims(auth.accessToken);
    const { JwtService } = await import('@nestjs/jwt');
    const jwt = app.get(JwtService);

    const noSid = await jwt.signAsync({ sub: withoutSid.sub, role: withoutSid.role });
    await me(noSid).expect(401);
    const otherSid = await jwt.signAsync({ sub: withoutSid.sub, role: withoutSid.role, sid: '01a1eec7-4c93-719f-a3e2-97ccd8e7b3a6' });
    await me(otherSid).expect(401);
  });
});
