import type { NestExpressApplication } from '@nestjs/platform-express';
import { meResponseSchema } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';

// Phase 9: your own account (name, password, sign-ins) and leaving a project.
describe('account settings (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (account: TestAccount | string) => ({
    Authorization: `Bearer ${typeof account === 'string' ? account : account.token}`,
  });
  const password = 'test-password-123';

  /** Signs in again as the same account: a second device. */
  const signIn = async (account: TestAccount, pw = password) =>
    (await api().post('/auth/login').send({ email: account.email, password: pw }).expect(200)).body as {
      accessToken: string;
      refreshToken: string;
    };

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  describe('name', () => {
    it('changes your own name, trimmed and checked', async () => {
      const me = await createAccount(app, 'Old name');
      const res = await api().patch('/me').set(as(me)).send({ name: '  New name ' }).expect(200);
      expect(meResponseSchema.strict().parse(res.body).name).toBe('New name');
      expect((await api().get('/me').set(as(me)).expect(200)).body.name).toBe('New name');
      await api().patch('/me').set(as(me)).send({ name: '' }).expect(400);
      // Nothing else can be changed through it (email, platform owner flag...).
      await api().patch('/me').set(as(me)).send({ name: 'X', isPlatformOwner: true }).expect(400);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: me.id } })).isPlatformOwner).toBe(false);
    });

    it('needs a signed-in account', async () => {
      await api().patch('/me').send({ name: 'Nobody' }).expect(401);
      await api().post('/me/password').send({ currentPassword: 'x', newPassword: 'abcdefgh1' }).expect(401);
      await api().post('/me/sign-out-others').expect(401);
    });
  });

  describe('password', () => {
    it('needs the current password; the new one follows the sign-up rules', async () => {
      const me = await createAccount(app, 'Me');
      const wrong = await api()
        .post('/me/password')
        .set(as(me))
        .send({ currentPassword: 'not-it-123', newPassword: 'brand-new-pass-1' })
        .expect(400);
      expect(wrong.body.issues).toEqual([{ path: 'currentPassword', message: 'That is not your current password.' }]);
      const short = await api().post('/me/password').set(as(me)).send({ currentPassword: password, newPassword: 'short' }).expect(400);
      expect(short.body.issues[0].path).toBe('newPassword');
      const same = await api().post('/me/password').set(as(me)).send({ currentPassword: password, newPassword: password }).expect(400);
      expect(same.body.issues[0].message).toMatch(/different/);
      // Nothing changed: the old password still works.
      await signIn(me);
    });

    it('changes it: other sign-ins end, this one stays, the old password stops working', async () => {
      const me = await createAccount(app, 'Me');
      const phone = await signIn(me);
      const res = await api()
        .post('/me/password')
        .set(as(me))
        .send({ currentPassword: password, newPassword: 'brand-new-pass-1' })
        .expect(200);
      expect(res.body).toEqual({ signedOut: 1 });

      await api().get('/me').set(as(me)).expect(200); // this sign-in stays
      await api().get('/me').set(as(phone.accessToken)).expect(401); // the phone is out
      await api().post('/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(401);
      await api().post('/auth/login').send({ email: me.email, password }).expect(401);
      await signIn(me, 'brand-new-pass-1');

      const sessions = await prisma.session.findMany({ where: { userId: me.id, revokedReason: 'password_changed' } });
      expect(sessions).toHaveLength(1);
    });

    it('limits wrong current passwords per account', async () => {
      const me = await createAccount(app, 'Me');
      const attempt = () =>
        api().post('/me/password').set(as(me)).send({ currentPassword: 'guess-guess-1', newPassword: 'brand-new-pass-1' });
      let status = 0;
      for (let i = 0; i < 12 && status !== 429; i += 1) status = (await attempt()).status;
      expect(status).toBe(429);
      // Even the right password is refused while locked.
      await api().post('/me/password').set(as(me)).send({ currentPassword: password, newPassword: 'brand-new-pass-1' }).expect(429);
    });
  });

  describe('sign out of all other devices', () => {
    it('ends every other sign-in of yours, and nobody else\'s', async () => {
      const me = await createAccount(app, 'Me');
      const other = await createAccount(app, 'Someone else');
      const phone = await signIn(me);
      const laptop = await signIn(me);

      expect((await api().post('/me/sign-out-others').set(as(me)).expect(200)).body).toEqual({ signedOut: 2 });
      await api().get('/me').set(as(me)).expect(200);
      await api().get('/me').set(as(phone.accessToken)).expect(401);
      await api().get('/me').set(as(laptop.accessToken)).expect(401);
      await api().get('/me').set(as(other)).expect(200);

      expect((await api().post('/me/sign-out-others').set(as(me)).expect(200)).body).toEqual({ signedOut: 0 });
    });
  });

  describe('leaving a project', () => {
    it('a field worker can leave; afterwards the project is gone for them', async () => {
      const lead = await createAccount(app, 'Lead');
      const worker = await createAccount(app, 'Worker');
      const projectId = await createProject(app, lead);
      await addMember(app, projectId, worker.id, 'COLLECTOR');

      await api().post(`/projects/${projectId}/leave`).set(as(worker)).expect(204);
      await api().get(`/projects/${projectId}`).set(as(worker)).expect(404);
      expect((await api().get('/projects').set(as(worker)).expect(200)).body).toEqual([]);
      // Leaving again: not a member any more, so "not found" like any stranger.
      await api().post(`/projects/${projectId}/leave`).set(as(worker)).expect(404);
    });

    it('the last research lead cannot leave; one of two can', async () => {
      const lead = await createAccount(app, 'Lead');
      const second = await createAccount(app, 'Second lead');
      const projectId = await createProject(app, lead);

      const refused = await api().post(`/projects/${projectId}/leave`).set(as(lead)).expect(409);
      expect(refused.body.message).toMatch(/at least one active research lead/);

      await addMember(app, projectId, second.id, 'OWNER');
      await api().post(`/projects/${projectId}/leave`).set(as(lead)).expect(204);
      await api().post(`/projects/${projectId}/leave`).set(as(second)).expect(409);
    });

    it('a deactivated second lead does not count', async () => {
      const lead = await createAccount(app, 'Lead');
      const second = await createAccount(app, 'Second lead');
      const projectId = await createProject(app, lead);
      await addMember(app, projectId, second.id, 'OWNER');
      await prisma.user.update({ where: { id: second.id }, data: { isActive: false } });
      await api().post(`/projects/${projectId}/leave`).set(as(lead)).expect(409);
    });

    it('a stranger gets "not found"', async () => {
      const lead = await createAccount(app, 'Lead');
      const stranger = await createAccount(app, 'Stranger');
      const projectId = await createProject(app, lead);
      await api().post(`/projects/${projectId}/leave`).set(as(stranger)).expect(404);
    });
  });
});
