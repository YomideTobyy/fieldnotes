import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { authResponseSchema, publicUserSchema, type AuthResponse } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { startApp, insertUser } from './helpers.js';

const password = 'starting-password-1';

describe('user management (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: AuthResponse;

  const api = () => request(app.getHttpServer());
  const as = (auth: AuthResponse) => ({ Authorization: `Bearer ${auth.accessToken}` });

  /**
   * Creates an account directly and logs in over HTTP. 'ADMIN': a platform
   * owner (who manages accounts); 'ENUMERATOR': a plain account.
   */
  async function userWithLogin(role: 'ADMIN' | 'ENUMERATOR'): Promise<AuthResponse> {
    const email = `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
    const user = await insertUser(app, { email, password, name: `A ${role}` });
    if (role === 'ADMIN') {
      await app.get(PrismaService).user.update({ where: { id: user.id }, data: { isPlatformOwner: true } });
    }
    return login(email, password);
  }

  async function login(email: string, pw: string): Promise<AuthResponse> {
    const res = await api().post('/auth/login').send({ email, password: pw }).expect(200);
    return authResponseSchema.parse(res.body);
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await userWithLogin('ADMIN');
  });

  // Each test logs in several times; keep the rate limits out of the way.
  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  describe('access control', () => {
    it('every account route is for the platform owner only', async () => {
      const enumerator = await userWithLogin('ENUMERATOR');
      const id = enumerator.user.id;
      const routes: [string, string, object?][] = [
        ['get', '/users'],
        ['patch', `/users/${id}`, { name: 'X' }],
        ['post', `/users/${id}/deactivate`],
        ['post', `/users/${id}/reactivate`],
        ['post', `/users/${id}/send-reset-email`],
        ['get', `/users/${id}/password-resets`],
        ['post', '/users/test-email'],
      ];
      for (const [method, path, body] of routes) {
        const call = (headers: Record<string, string>) =>
          api()[method as 'post'](path).set(headers).send(body ?? {});
        await call({}).expect(401);
        await call(as(enumerator)).expect(403);
      }
    });
  });

  describe('GET /users and PATCH /users/:id', () => {
    it('lists users with their status, never a password hash', async () => {
      const res = await api().get('/users').set(as(admin)).expect(200);
      const users = publicUserSchema.strict().array().parse(res.body);
      expect(users.find((u) => u.id === admin.user.id)).toMatchObject({ isPlatformOwner: true, isActive: true });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$argon2/);
    });

    it('renames an account; there is no global role to change any more', async () => {
      const target = await userWithLogin('ENUMERATOR');
      const res = await api()
        .patch(`/users/${target.user.id}`)
        .set(as(admin))
        .send({ name: '  Renamed Person ' })
        .expect(200);
      expect(res.body).toMatchObject({ name: 'Renamed Person', isPlatformOwner: false });
      await api().patch(`/users/${target.user.id}`).set(as(admin)).send({ name: 'X', role: 'ADMIN' }).expect(400);
      await api().patch(`/users/${target.user.id}`).set(as(admin)).send({ name: 'X', isPlatformOwner: true }).expect(400);
    });

    it('rejects an empty or unknown change, and unknown users', async () => {
      const target = await userWithLogin('ENUMERATOR');
      await api().patch(`/users/${target.user.id}`).set(as(admin)).send({}).expect(400);
      await api().patch(`/users/${target.user.id}`).set(as(admin)).send({ email: 'x@y.co' }).expect(400);
      await api().patch(`/users/${randomUUID()}`).set(as(admin)).send({ name: 'X' }).expect(404);
    });

    it('the platform owner cannot deactivate themselves', async () => {
      const off = await api().post(`/users/${admin.user.id}/deactivate`).set(as(admin)).expect(403);
      expect(off.body.message).toBe('You cannot deactivate your own account.');
    });

    it('two platform owners deactivating each other at the same moment cannot leave zero', async () => {
      const a = await userWithLogin('ADMIN');
      const b = await userWithLogin('ADMIN');
      // Make both requests wait on the admin-changes lock, so they truly overlap.
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const holding = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fieldnotes:account-changes'))`;
        await released;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const both = Promise.all([
        api().post(`/users/${b.user.id}/deactivate`).set(as(a)),
        api().post(`/users/${a.user.id}/deactivate`).set(as(b)),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      release();
      await holding;
      const results = await both;

      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      const loser = results.find((r) => r.status === 403)!;
      expect(loser.body.message).toBe('You are no longer an active platform owner.');
      const owners = await prisma.user.findMany({ where: { id: { in: [a.user.id, b.user.id] } } });
      expect(owners.filter((u) => u.isActive)).toHaveLength(1);
    });
  });

  describe('deactivation', () => {
    it('locks the user out at once: login, access token and refresh token', async () => {
      const email = `worker-${randomUUID().slice(0, 8)}@example.com`;
      await insertUser(app, { email, password, name: 'Worker' });
      const session = await login(email, password);

      const res = await api().post(`/users/${session.user.id}/deactivate`).set(as(admin)).expect(200);
      expect(res.body.isActive).toBe(false);

      await api().get('/me').set(as(session)).expect(401);
      await api().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
      const denied = await api().post('/auth/login').send({ email, password }).expect(401);
      // The same answer as a wrong password: it does not reveal the account state.
      expect(denied.body.message).toBe('Invalid email or password');

      // Deactivating again is harmless.
      await api().post(`/users/${session.user.id}/deactivate`).set(as(admin)).expect(200);
    });

    it('reactivation lets the user log in again (old sessions stay ended)', async () => {
      const email = `back-${randomUUID().slice(0, 8)}@example.com`;
      await insertUser(app, { email, password, name: 'Back' });
      const old = await login(email, password);
      await api().post(`/users/${old.user.id}/deactivate`).set(as(admin)).expect(200);
      await api().post(`/users/${old.user.id}/reactivate`).set(as(admin)).expect(200);

      await login(email, password);
      await api().post('/auth/refresh').send({ refreshToken: old.refreshToken }).expect(401);
    });

    it('can deactivate another admin while an active admin remains', async () => {
      const other = await userWithLogin('ADMIN');
      await api().post(`/users/${other.user.id}/deactivate`).set(as(admin)).expect(200);
      await api().get('/users').set(as(other)).expect(401);
    });
  });

  describe('logins racing a reset or a deactivation', () => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    // Which request wins depends on timing (password hashing speed), so each
    // case runs in both orders across many small delays. The rule checked is
    // the same every time: an old-password session must not outlive the reset.
    // (Without the row-lock re-check in AuthService.login, this test fails.)
    it('a login during a password reset never keeps a session the reset should end', async () => {
      // A reset with an emailed link (Phase 9g: the platform owner can no longer set a password).
      const reset = async (id: string) => {
        const token = randomUUID().replaceAll('-', '') + 'abcdefghijk';
        await prisma.passwordResetToken.create({
          data: { userId: id, tokenHash: createHash('sha256').update(token).digest('hex'), method: 'EMAIL', expiresAt: new Date(Date.now() + 3_600_000) },
        });
        return api().post('/auth/reset-password').send({ token, password: 'brand-new-password' }).then((r) => r);
      };
      const oldPasswordLogin = (email: string) =>
        api().post('/auth/login').send({ email, password }).then((r) => r);

      for (const loginFirst of [false, true]) {
        for (let delay = 0; delay < 120; delay += 12) {
          const email = `race-reset-${loginFirst ? 'l' : 'r'}${delay}@example.com`;
          const user = await insertUser(app, { email, password, name: 'Race' });
          app.get(RateLimiter).clear();

          const first = loginFirst ? oldPasswordLogin(email) : reset(user.id);
          await sleep(delay);
          const second = loginFirst ? reset(user.id) : oldPasswordLogin(email);
          const [a, b] = await Promise.all([first, second]);
          const [login, change] = loginFirst ? [a, b] : [b, a];

          expect(change.status).toBe(204);
          expect([200, 401]).toContain(login.status);
          if (login.status === 200) {
            // The reset finished after this login: it must have ended the session.
            await api().get('/me').set(as(login.body)).expect(401);
            await api().post('/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(401);
          }
        }
      }
    });

    it('a login during a deactivation leaves no session that reactivation could revive', async () => {
      let refusedMidLogin = 0;
      for (let delay = 0; delay < 60; delay += 6) {
        const email = `race-deact-${delay}@example.com`;
        const user = await insertUser(app, { email, password, name: 'Race' });
        // Give the login a head start into the slow password check, then deactivate.
        app.get(RateLimiter).clear();
        const loggingIn = api().post('/auth/login').send({ email, password }).then((r) => r);
        await sleep(delay);
        await api().post(`/users/${user.id}/deactivate`).set(as(admin)).expect(200);
        const login = await loggingIn;
        await api().post(`/users/${user.id}/reactivate`).set(as(admin)).expect(200);

        if (login.status === 200) {
          // The login won the race: reactivation must not have revived its session.
          await api().get('/me').set(as(login.body)).expect(401);
          await api().post('/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(401);
        } else {
          // The user was active when this login started, so a refusal means the
          // deactivation landed mid-login: proof the race window was exercised.
          expect(login.status).toBe(401);
          refusedMidLogin++;
        }
      }
      expect(refusedMidLogin).toBeGreaterThan(0);
    });
  });

  // Phase 9g: the platform owner can't obtain, see, set or use anyone else's password or reset link.
  describe('the platform owner and passwords', () => {
    it('has no route to make an account, set a password or make a reset link (404, nothing changes)', async () => {
      const email = `reset-${randomUUID().slice(0, 8)}@example.com`;
      await insertUser(app, { email, password, name: 'Reset' });
      const session = await login(email, password);
      const id = session.user.id;
      const before = await prisma.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true } });

      await api().post('/users').set(as(admin)).send({ email: 'n@example.com', password: 'brand-new-password', name: 'N' }).expect(404);
      await api().post(`/users/${id}/reset-password`).set(as(admin)).send({ password: 'brand-new-password' }).expect(404);
      await api().post(`/users/${id}/reset-link`).set(as(admin)).expect(404);

      const after = await prisma.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true } });
      expect(after.passwordHash).toBe(before.passwordHash);
      expect(await prisma.passwordResetToken.count({ where: { userId: id } })).toBe(0);
      await api().get('/me').set(as(session)).expect(200);
      await api().post('/auth/login').send({ email, password: 'brand-new-password' }).expect(401);
    });
  });
});
