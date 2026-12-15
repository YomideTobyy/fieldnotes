import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resetLinkResponseSchema } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PasswordResetService } from '../src/password-reset/password-reset.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { JobQueues } from '../src/queues/job-queues.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';

// Phase 9c: password recovery without email. One-time links from a research
// lead (for a field worker whose every project the lead leads) or from the
// platform owner (anyone), and the append-only record of every reset.
describe('reset links (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });
  const password = 'test-password-123';
  const ANOTHER_PROJECT = 'This person is also in another project; they must use email recovery or ask the platform owner.';

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  /** A lead, their project, and a field worker in it. */
  async function team() {
    const lead = await createAccount(app, 'Lead');
    const worker = await createAccount(app, 'Worker');
    const projectId = await createProject(app, lead, 'Water study');
    await addMember(app, projectId, worker.id, 'COLLECTOR');
    return { lead, worker, projectId };
  }

  const leadLink = (lead: TestAccount, projectId: string, userId: string) =>
    api().post(`/projects/${projectId}/members/${userId}/reset-link`).set(as(lead));

  const login = (email: string, pw: string) => api().post('/auth/login').send({ email, password: pw });

  describe('a research lead, for a field worker', () => {
    it('makes a link that works once: new password, every sign-in ended, recorded', async () => {
      const { lead, worker, projectId } = await team();
      const phone = (await login(worker.email, password).expect(200)).body;

      const made = resetLinkResponseSchema.parse((await leadLink(lead, projectId, worker.id).expect(201)).body);
      const hoursLeft = (Date.parse(made.expiresAt) - Date.now()) / 3_600_000;
      expect(hoursLeft).toBeGreaterThan(23.9);
      expect(hoursLeft).toBeLessThanOrEqual(24);

      // Only a hash is stored, never the token.
      const stored = await prisma.passwordResetToken.findMany({ where: { userId: worker.id } });
      expect(stored).toHaveLength(1);
      expect(stored[0]!.tokenHash).toBe(createHash('sha256').update(made.token).digest('hex'));
      expect(JSON.stringify(stored)).not.toContain(made.token);

      expect((await api().post('/auth/reset-password/check').send({ token: made.token }).expect(200)).body).toEqual({
        valid: true,
        email: worker.email,
        expiresAt: made.expiresAt,
      });
      await api().post('/auth/reset-password').send({ token: made.token, password: 'short' }).expect(400);
      await api().post('/auth/reset-password').send({ token: made.token, password: 'chosen-by-worker-1' }).expect(204);

      await api().get('/me').set(as(worker)).expect(401);
      await api().post('/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(401);
      await login(worker.email, password).expect(401);
      const fresh = (await login(worker.email, 'chosen-by-worker-1').expect(200)).body;

      // Once only.
      const again = await api().post('/auth/reset-password').send({ token: made.token, password: 'another-one-1' }).expect(400);
      expect(again.body.message).toMatch(/expired or was already used/);
      expect((await api().post('/auth/reset-password/check').send({ token: made.token }).expect(200)).body).toEqual({ valid: false });

      // The worker sees who did it.
      const record = (await api().get('/me/password-resets').set({ Authorization: `Bearer ${fresh.accessToken}` }).expect(200)).body;
      expect(record).toEqual([
        expect.objectContaining({ event: 'PASSWORD_CHANGED', method: 'LEAD_LINK', actor: expect.objectContaining({ id: lead.id }), projectName: 'Water study' }),
        expect.objectContaining({ event: 'LINK_CREATED', method: 'LEAD_LINK', actor: expect.objectContaining({ id: lead.id }), projectName: 'Water study' }),
      ]);
    });

    it('refuses when the person is also in a project this lead does not lead', async () => {
      const { lead, worker, projectId } = await team();
      const otherLead = await createAccount(app, 'Other lead');
      const other = await createProject(app, otherLead, 'Other study');
      await addMember(app, other, worker.id, 'COLLECTOR');

      const refused = await leadLink(lead, projectId, worker.id).expect(403);
      expect(refused.body.message).toBe(ANOTHER_PROJECT);
      expect(await prisma.passwordResetToken.count({ where: { userId: worker.id } })).toBe(0);

      // If this lead leads that project too, it is allowed.
      await addMember(app, other, lead.id, 'OWNER');
      await leadLink(lead, projectId, worker.id).expect(201);
    });

    it('never for a research lead (here or anywhere), the platform owner, yourself, or a stranger', async () => {
      const { lead, worker, projectId } = await team();
      const coLead = await createAccount(app, 'Co-lead');
      await addMember(app, projectId, coLead.id, 'OWNER');
      expect((await leadLink(lead, projectId, coLead.id).expect(403)).body.message).toMatch(/research lead's password/);

      // A field worker here who leads a project of their own.
      const leadElsewhere = await createAccount(app, 'Leads elsewhere');
      await addMember(app, projectId, leadElsewhere.id, 'COLLECTOR');
      await createProject(app, leadElsewhere, 'Their own study');
      // Said as "another project": this lead learns nothing about projects they aren't in.
      expect((await leadLink(lead, projectId, leadElsewhere.id).expect(403)).body.message).toBe(ANOTHER_PROJECT);

      const platform = await createAccount(app, 'Platform owner');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      await addMember(app, projectId, platform.id, 'COLLECTOR');
      await leadLink(lead, projectId, platform.id).expect(403);

      await leadLink(lead, projectId, lead.id).expect(400);
      const stranger = await createAccount(app, 'Stranger');
      await leadLink(lead, projectId, stranger.id).expect(404);

      await prisma.user.update({ where: { id: worker.id }, data: { isActive: false } });
      await leadLink(lead, projectId, worker.id).expect(409);
      const ids = [coLead.id, leadElsewhere.id, platform.id, lead.id, stranger.id, worker.id];
      expect(await prisma.passwordResetToken.count({ where: { userId: { in: ids } } })).toBe(0);
    });

    it('field workers and other projects\' leads cannot make links', async () => {
      const { worker, projectId } = await team();
      const colleague = await createAccount(app, 'Colleague');
      await addMember(app, projectId, colleague.id, 'COLLECTOR');
      // Refused by the route's own lock (the guard), before the service's second check.
      const refused = await leadLink(worker, projectId, colleague.id).expect(403);
      expect(refused.body.message).not.toMatch(/no longer a research lead/);

      const outsider = await createAccount(app, 'Outside lead');
      await createProject(app, outsider, 'Unrelated');
      await leadLink(outsider, projectId, worker.id).expect(404);
    });

    it('re-checks, under the project lock, that the lead is still a lead', async () => {
      const { lead, worker, projectId } = await team();
      // Hold the project row: the request passes the guard (still a lead), then waits...
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const holding = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId}::uuid FOR UPDATE`;
        await released;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const made = leadLink(lead, projectId, worker.id).then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 300));
      // ...while it waits, the lead is made a field worker (another lead did it).
      await prisma.projectMember.update({ where: { projectId_userId: { projectId, userId: lead.id } }, data: { role: 'COLLECTOR' } });
      release();
      await holding;
      const res = await made;
      expect(res.status).toBe(403);
      expect(res.body.message).toBe('You are no longer a research lead of this project.');
      expect(await prisma.passwordResetToken.count({ where: { userId: worker.id } })).toBe(0);
    });

    it('is checked again when it is used: another project, a project of their own, or the lead stepping down cancels it', async () => {
      const use = (token: string) => api().post('/auth/reset-password').send({ token, password: 'the-lead-chose-1' });

      // a) The field worker joined another project after the link was made.
      const a = await team();
      const tokenA = (await leadLink(a.lead, a.projectId, a.worker.id).expect(201)).body.token as string;
      const otherLead = await createAccount(app, 'Other lead');
      await addMember(app, await createProject(app, otherLead, 'Other study'), a.worker.id, 'COLLECTOR');
      expect((await use(tokenA).expect(403)).body.message).toMatch(/no longer works/);

      // b) They started a project of their own (now a research lead).
      const b = await team();
      const tokenB = (await leadLink(b.lead, b.projectId, b.worker.id).expect(201)).body.token as string;
      await createProject(app, b.worker, 'Their own study');
      await use(tokenB).expect(403);

      // c) The lead who made it is a field worker now, or d) deactivated.
      const c = await team();
      const tokenC = (await leadLink(c.lead, c.projectId, c.worker.id).expect(201)).body.token as string;
      await addMember(app, c.projectId, c.lead.id, 'COLLECTOR');
      await use(tokenC).expect(403);
      const d = await team();
      const tokenD = (await leadLink(d.lead, d.projectId, d.worker.id).expect(201)).body.token as string;
      await prisma.user.update({ where: { id: d.lead.id }, data: { isActive: false } });
      await use(tokenD).expect(403);

      for (const { worker } of [a, b, c, d]) await login(worker.email, password).expect(200);
      const workers = [a, b, c, d].map(({ worker }) => worker.id);
      expect(await prisma.passwordResetAudit.count({ where: { targetId: { in: workers }, event: 'PASSWORD_CHANGED' } })).toBe(0);
    });

    it('a promotion elsewhere waits while a link is checked (the account row is locked)', async () => {
      const { worker } = await team();
      const otherLead = await createAccount(app, 'Other lead');
      const other = await createProject(app, otherLead, 'Other study');
      await addMember(app, other, worker.id, 'COLLECTOR');
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      // What a link check holds while it counts the person's projects.
      const holding = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${worker.id}::uuid FOR UPDATE`;
        await released;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const promote = api().patch(`/projects/${other}/members/${worker.id}`).set(as(otherLead)).send({ role: 'OWNER' }).then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const during = await prisma.projectMember.findUniqueOrThrow({ where: { projectId_userId: { projectId: other, userId: worker.id } } });
      expect(during.role).toBe('COLLECTOR');
      release();
      await holding;
      expect((await promote).status).toBe(200);
    });

    it('changing your own password, or being deactivated, cancels waiting links', async () => {
      const { lead, worker, projectId } = await team();
      const before = (await leadLink(lead, projectId, worker.id).expect(201)).body.token as string;
      await api().post('/me/password').set(as(worker)).send({ currentPassword: password, newPassword: 'my-own-choice-12' }).expect(200);
      await api().post('/auth/reset-password').send({ token: before, password: 'the-lead-chose-1' }).expect(400);
      await login(worker.email, 'my-own-choice-12').expect(200);

      const platform = await createAccount(app, 'Platform owner');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      const second = (await leadLink(lead, projectId, worker.id).expect(201)).body.token as string;
      await api().post(`/users/${worker.id}/deactivate`).set(as(platform)).expect(200);
      await api().post(`/users/${worker.id}/reactivate`).set(as(platform)).expect(200);
      await api().post('/auth/reset-password').send({ token: second, password: 'the-lead-chose-1' }).expect(400);
      expect(await prisma.passwordResetToken.count({ where: { userId: worker.id, usedAt: null } })).toBe(0);
    });

    it('a new link replaces the older one; an expired link does nothing', async () => {
      const { lead, worker, projectId } = await team();
      const first = (await leadLink(lead, projectId, worker.id).expect(201)).body.token as string;
      const second = (await leadLink(lead, projectId, worker.id).expect(201)).body.token as string;
      await api().post('/auth/reset-password').send({ token: first, password: 'from-first-link-1' }).expect(400);

      await prisma.passwordResetToken.updateMany({ where: { userId: worker.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await api().post('/auth/reset-password/check').send({ token: second }).expect(200)).body).toEqual({ valid: false });
      await api().post('/auth/reset-password').send({ token: second, password: 'from-second-link-1' }).expect(400);
      await login(worker.email, password).expect(200);
    });

    it('a link stops working when the account is deactivated', async () => {
      const { lead, worker, projectId } = await team();
      const token = (await leadLink(lead, projectId, worker.id).expect(201)).body.token as string;
      await prisma.user.update({ where: { id: worker.id }, data: { isActive: false } });
      await api().post('/auth/reset-password').send({ token, password: 'while-deactivated-1' }).expect(400);
    });

    it('is rate limited per person reset', async () => {
      const { lead, worker, projectId } = await team();
      for (let i = 0; i < 5; i += 1) await leadLink(lead, projectId, worker.id).expect(201);
      await leadLink(lead, projectId, worker.id).expect(429);
    });
  });

  describe('the platform owner', () => {
    it('can make a link for anyone (also a research lead elsewhere), recorded and visible', async () => {
      const platform = await createAccount(app, 'Platform owner');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      const { lead } = await team();

      const token = (await api().post(`/users/${lead.id}/reset-link`).set(as(platform)).expect(201)).body.token as string;
      await api().post('/auth/reset-password').send({ token, password: 'lead-new-pass-1' }).expect(204);
      const record = (await api().get(`/users/${lead.id}/password-resets`).set(as(platform)).expect(200)).body;
      expect(record.map((r: { event: string; method: string }) => `${r.event}/${r.method}`)).toEqual([
        'PASSWORD_CHANGED/OWNER_LINK',
        'LINK_CREATED/OWNER_LINK',
      ]);
      expect(record[0].actor.id).toBe(platform.id);
    });

    it('only the platform owner', async () => {
      const { lead, worker } = await team();
      // Refused by the guard ("only the platform owner"), not just by the service's second check.
      const link = await api().post(`/users/${worker.id}/reset-link`).set(as(lead)).expect(403);
      expect(link.body.message).toBe('Only the platform owner can do this.');
      const record = await api().get(`/users/${worker.id}/password-resets`).set(as(lead)).expect(403);
      expect(record.body.message).toBe('Only the platform owner can do this.');
    });
  });

  describe('using a link', () => {
    it('refuses malformed or unknown tokens without saying more', async () => {
      await api().post('/auth/reset-password/check').send({ token: 'short' }).expect(400);
      await api().post('/auth/reset-password').send({ token: 'x'.repeat(43), password: 'whatever-pass-1', extra: 1 }).expect(400);
      expect((await api().post('/auth/reset-password/check').send({ token: 'x'.repeat(43) }).expect(200)).body).toEqual({ valid: false });
      await api().post('/auth/reset-password').send({ token: 'x'.repeat(43), password: 'whatever-pass-1' }).expect(400);
    });

    it('limits attempts per address', async () => {
      let status = 0;
      for (let i = 0; i < 25 && status !== 429; i += 1) {
        status = (await api().post('/auth/reset-password').send({ token: 'y'.repeat(43), password: 'whatever-pass-1' })).status;
      }
      expect(status).toBe(429);
    });
  });

  describe('forgot password by email (Phase 9d)', () => {
    const queued: string[] = [];
    beforeEach(() => {
      queued.length = 0;
      app.get(PasswordResetService).emailEnabled = true;
      vi.spyOn(app.get(JobQueues), 'addPasswordResetEmail').mockImplementation(async (userId) => void queued.push(userId));
      vi.spyOn(app.get(JobQueues), 'addTestEmail').mockImplementation(async (userId) => void queued.push(`test:${userId}`));
    });
    afterAll(() => {
      app.get(PasswordResetService).emailEnabled = false;
      vi.restoreAllMocks();
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

    it('off unless configured: says to ask the research lead', async () => {
      app.get(PasswordResetService).emailEnabled = false;
      expect((await api().get('/auth/recovery-options').expect(200)).body).toEqual({ email: false });
      const off = await api().post('/auth/forgot-password').send({ email: 'someone@example.com' }).expect(404);
      expect(off.body.message).toMatch(/Ask your research lead/);
      app.get(PasswordResetService).emailEnabled = true;
      expect((await api().get('/auth/recovery-options').expect(200)).body).toEqual({ email: true });
    });

    it('the same answer whether or not the account exists; only real, active accounts get an email', async () => {
      const someone = await createAccount(app, 'Someone');
      const off = await createAccount(app, 'Deactivated');
      await prisma.user.update({ where: { id: off.id }, data: { isActive: false } });

      const known = await api().post('/auth/forgot-password').send({ email: someone.email.toUpperCase() }).expect(202);
      const unknown = await api().post('/auth/forgot-password').send({ email: 'nobody-here@example.com' }).expect(202);
      const deactivated = await api().post('/auth/forgot-password').send({ email: off.email }).expect(202);
      expect(unknown.body).toEqual(known.body);
      expect(deactivated.body).toEqual(known.body);
      await settle();
      expect(queued).toEqual([someone.id]);
    });

    it('limits per email (silently: same answer, nothing sent) and per address (429)', async () => {
      const someone = await createAccount(app, 'Someone');
      for (let i = 0; i < 5; i += 1) await api().post('/auth/forgot-password').send({ email: someone.email }).expect(202);
      await settle();
      expect(queued).toEqual([someone.id, someone.id, someone.id]);

      let status = 0;
      for (let i = 0; i < 12 && status !== 429; i += 1) {
        status = (await api().post('/auth/forgot-password').send({ email: `x${i}@example.com` })).status;
      }
      expect(status).toBe(429);
    });

    it('checks the request (an email address, nothing else)', async () => {
      await api().post('/auth/forgot-password').send({ email: 'not-an-email' }).expect(400);
      await api().post('/auth/forgot-password').send({ email: 'a@example.com', password: 'x' }).expect(400);
    });

    it('the platform owner can send a test email to themselves; nobody else can', async () => {
      const platform = await createAccount(app, 'Platform owner');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      expect((await api().post('/users/test-email').set(as(platform)).expect(202)).body).toEqual({ sentTo: platform.email });
      expect(queued).toEqual([`test:${platform.id}`]);
      const lead = await createAccount(app, 'Lead');
      await api().post('/users/test-email').set(as(lead)).expect(403);
      app.get(PasswordResetService).emailEnabled = false;
      await api().post('/users/test-email').set(as(platform)).expect(409);
    });
  });
});
