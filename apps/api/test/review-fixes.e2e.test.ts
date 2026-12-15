import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service.js';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';

// The findings of the independent authorization review (Phase 5), each
// pinned by a test so it can't come back.

const definition: FormDefinition = {
  questions: [{ id: 'size', type: 'number', label: 'Household size', required: true }],
};

describe('authorization review fixes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(() => app.get(RateLimiter).clear());
  afterAll(async () => {
    await app?.close();
  });

  async function platformOwner(): Promise<TestAccount> {
    const owner = await createAccount(app, 'Platform owner');
    await prisma.user.update({ where: { id: owner.id }, data: { isPlatformOwner: true } });
    return owner;
  }

  // Phase 9 let the platform owner reset anyone; Phase 9g took that back (the
  // user's decision): the platform owner never sets, sees or uses anyone
  // else's password or reset link. The reset record stays append-only.
  it("the platform owner can't reset a password; the reset record can't be changed or removed", async () => {
    const owner = await platformOwner();
    const leadB = await createAccount(app, 'Lead of B');
    const projectB = await createProject(app, leadB, 'Project B');
    await api().post(`/users/${leadB.id}/reset-password`).set(as(owner)).send({ password: 'a-new-password-1' }).expect(404);
    await api().post(`/users/${leadB.id}/reset-link`).set(as(owner)).expect(404);
    await api().post('/auth/login').send({ email: leadB.email, password: 'a-new-password-1' }).expect(401);

    // A record (a research lead's link for a field worker), which nobody can alter.
    const worker = await createAccount(app, 'Worker of B');
    await addMember(app, projectB, worker.id, 'COLLECTOR');
    await api().post(`/projects/${projectB}/members/${worker.id}/reset-link`).set(as(leadB)).expect(201);
    await expect(prisma.passwordResetAudit.deleteMany({ where: { targetId: worker.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.passwordResetAudit.updateMany({ where: { targetId: worker.id }, data: { actorId: null } })).rejects.toThrow(/append-only/);
    // ...and neither can the accounts it names.
    await expect(prisma.user.delete({ where: { id: leadB.id } })).rejects.toThrow();
  });

  it('an account change re-checks, under the lock, that the actor is still an active platform owner', async () => {
    const owner = await platformOwner();
    const target = await createAccount(app, 'Target');
    // Hold the account lock: the request passes the guard (still owner), then waits...
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const holding = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fieldnotes:account-changes'))`;
      await released;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reset = api().patch(`/users/${target.id}`).set(as(owner)).send({ name: 'Renamed while waiting' }).then((r) => r);
    await new Promise((resolve) => setTimeout(resolve, 300));
    // ...while it waits, the actor stops being platform owner.
    await prisma.user.update({ where: { id: owner.id }, data: { isPlatformOwner: false } });
    release();
    await holding;
    const res = await reset;
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('You are no longer an active platform owner.');
  });

  it("removing someone replaces the join code, so they can't simply rejoin", async () => {
    const lead = await createAccount(app, 'Lead');
    const projectId = await createProject(app, lead, 'Rejoin test');
    const code = (await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body.joinCode;
    const worker = await createAccount(app, 'Removed worker');
    await api().post('/projects/join').set(as(worker)).send({ code }).expect(200);

    const removed = await api().delete(`/projects/${projectId}/members/${worker.id}`).set(as(lead)).expect(200);
    expect(removed.body).toEqual({ joinCodeReplaced: true });
    await api().post('/projects/join').set(as(worker)).send({ code }).expect(404);
    const now = (await api().get(`/projects/${projectId}`).set(as(lead)).expect(200)).body.joinCode;
    expect(now).not.toBe(code);

    // With joining off, nothing to replace.
    await api().delete(`/projects/${projectId}/join-code`).set(as(lead)).expect(204);
    const second = await createAccount(app, 'Second');
    await addMember(app, projectId, second.id, 'COLLECTOR');
    const off = await api().delete(`/projects/${projectId}/members/${second.id}`).set(as(lead)).expect(200);
    expect(off.body).toEqual({ joinCodeReplaced: false });
  });

  it('a deactivated research lead does not count as the project keeping a lead', async () => {
    const lead = await createAccount(app, 'Active lead');
    const projectId = await createProject(app, lead, 'Lead count');
    const gone = await createAccount(app, 'Deactivated lead');
    await addMember(app, projectId, gone.id, 'OWNER');
    await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } });
    const res = await api().patch(`/projects/${projectId}/members/${lead.id}`).set(as(lead)).send({ role: 'COLLECTOR' }).expect(409);
    expect(res.body.message).toBe('A project must always have at least one active research lead.');
  });

  it('two joins by the same person at the same moment both succeed (one membership)', async () => {
    const lead = await createAccount(app, 'Lead');
    const projectId = await createProject(app, lead, 'Double join');
    const code = (await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body.joinCode;
    const worker = await createAccount(app, 'Eager');
    const results = await Promise.all([1, 2, 3].map(() => api().post('/projects/join').set(as(worker)).send({ code })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await prisma.projectMember.count({ where: { projectId, userId: worker.id } })).toBe(1);
  });

  it("another project's submission id, sent with one's own form version, reveals nothing about it", async () => {
    // Project B with a submission.
    const leadB = await createAccount(app, 'Lead B');
    const projectB = await createProject(app, leadB, 'B');
    const form = await api().post(`/projects/${projectB}/forms`).set(as(leadB)).send({ title: 'B form' }).expect(201);
    await api().put(`/projects/${projectB}/forms/${form.body.id}/versions/1`).set(as(leadB)).send({ schemaJson: definition }).expect(200);
    const versionB = (await api().post(`/projects/${projectB}/forms/${form.body.id}/versions/1/publish`).set(as(leadB)).expect(200)).body.id;
    const secretId = randomUUID();
    await api().post('/sync/submissions').set(as(leadB)).send({ submissions: [{ id: secretId, formVersionId: versionB, answers: { size: 7 }, collectedAt: new Date().toISOString() }] }).expect(200);

    // Project A's worker reuses that id with A's own version.
    const leadA = await createAccount(app, 'Lead A');
    const projectA = await createProject(app, leadA, 'A');
    const formA = await api().post(`/projects/${projectA}/forms`).set(as(leadA)).send({ title: 'A form' }).expect(201);
    await api().put(`/projects/${projectA}/forms/${formA.body.id}/versions/1`).set(as(leadA)).send({ schemaJson: definition }).expect(200);
    const versionA = (await api().post(`/projects/${projectA}/forms/${formA.body.id}/versions/1/publish`).set(as(leadA)).expect(200)).body.id;
    const res = await api().post('/sync/submissions').set(as(leadA)).send({ submissions: [{ id: secretId, formVersionId: versionA, answers: { size: 1 }, collectedAt: new Date().toISOString() }] }).expect(200);
    const result = res.body.results[0];
    expect(result.status).toBe('rejected');
    // The same words as any taken id: not who has it, nor where.
    expect(result.errors).toEqual([
      { questionId: null, code: 'id_conflict', message: expect.stringMatching(/^This submission id is already in use\./) },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/enumerator|another|project/i);
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: secretId } })).answersJson).toEqual({ size: 7 });
  });

  it('with PLATFORM_OWNER_EMAIL set, only that account becomes platform owner (not whoever signs up first)', async () => {
    const auth = app.get(AuthService);
    // A server where no platform owner exists yet.
    await prisma.user.updateMany({ data: { isPlatformOwner: false } });
    auth.platformOwnerEmail = 'boss@example.com';
    try {
      const stranger = await api()
        .post('/auth/register')
        .send({ email: `stranger-${randomUUID().slice(0, 6)}@example.com`, password: 'a-good-password', name: 'Stranger' })
        .expect(201);
      expect(stranger.body.user.isPlatformOwner).toBe(false);
      const boss = await api().post('/auth/register').send({ email: ' Boss@Example.com ', password: 'a-good-password', name: 'Boss' }).expect(201);
      expect(boss.body.user.isPlatformOwner).toBe(true);
    } finally {
      auth.platformOwnerEmail = '';
    }
  });
});
