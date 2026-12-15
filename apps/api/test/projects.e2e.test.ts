import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  formatJoinCode,
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  projectDetailSchema,
  projectMemberSchema,
  projectSummarySchema,
} from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ProjectsService } from '../src/projects/projects.service.js';
import { createAccount, createProject, startApp, type TestAccount } from './helpers.js';

describe('projects (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (account: TestAccount) => ({ Authorization: `Bearer ${account.token}` });

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    app.get(RateLimiter).clear();
    app.get(ProjectsService).leadSignup = 'open';
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('creating projects', () => {
    it('anyone may start one when LEAD_SIGNUP=open; they become its research lead', async () => {
      const lead = await createAccount(app, 'Lead');
      const res = await api().post('/projects').set(as(lead)).send({ name: '  Water study ', description: 'Rural' }).expect(201);
      const project = projectDetailSchema.strict().parse(res.body);
      expect(project).toMatchObject({ name: 'Water study', description: 'Rural', role: 'OWNER', memberCount: 1, joinCode: null });
      const mine = await api().get('/projects').set(as(lead)).expect(200);
      expect(projectSummarySchema.array().parse(mine.body)).toEqual([expect.objectContaining({ id: project.id, role: 'OWNER' })]);
    });

    it('the creator gets a participant prefix from the project name (Phase 9), editable on the Team page', async () => {
      const lead = await createAccount(app, 'Lead');
      const project = (await api().post('/projects').set(as(lead)).send({ name: 'Livelihoods of migrants' }).expect(201)).body;
      const members = (await api().get(`/projects/${project.id}/members`).set(as(lead)).expect(200)).body;
      expect(members).toEqual([expect.objectContaining({ userId: lead.id, role: 'OWNER', participantPrefix: 'LOM' })]);
      await api().patch(`/projects/${project.id}/members/${lead.id}`).set(as(lead)).send({ participantPrefix: 'to' }).expect(200);
      const after = (await api().get(`/projects/${project.id}/members`).set(as(lead)).expect(200)).body;
      expect(after[0].participantPrefix).toBe('TO');
    });

    it('with LEAD_SIGNUP=closed only the platform owner may; /me says who can', async () => {
      app.get(ProjectsService).leadSignup = 'closed';
      const someone = await createAccount(app, 'Someone');
      const refused = await api().post('/projects').set(as(someone)).send({ name: 'Mine' }).expect(403);
      expect(refused.body.message).toMatch(/turned off on this server/);
      expect((await api().get('/me').set(as(someone)).expect(200)).body.canCreateProjects).toBe(false);

      const platform = await createAccount(app, 'Platform');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      await api().post('/projects').set(as(platform)).send({ name: 'Official' }).expect(201);
      expect((await api().get('/me').set(as(platform)).expect(200)).body.canCreateProjects).toBe(true);
    });

    it('checks names, and ignores nothing silently', async () => {
      const lead = await createAccount(app, 'Lead');
      await api().post('/projects').set(as(lead)).send({ name: '  ' }).expect(400);
      await api().post('/projects').set(as(lead)).send({ name: 'X', joinCode: 'ABCDEFGH' }).expect(400);
      await api().post('/projects').send({ name: 'No token' }).expect(401);
    });

    it('a new account belongs to no project and sees nothing', async () => {
      const fresh = await createAccount(app, 'Fresh');
      expect((await api().get('/projects').set(as(fresh)).expect(200)).body).toEqual([]);
      const sync = await api().get('/sync/forms').set(as(fresh)).expect(200);
      expect(sync.body).toMatchObject({ projects: [], versions: [] });
    });
  });

  describe('managing a project', () => {
    let lead: TestAccount;
    let projectId: string;
    beforeAll(async () => {
      lead = await createAccount(app, 'Manager');
      projectId = await createProject(app, lead, 'Managed');
    });

    it('research leads rename it and change or clear its description', async () => {
      const res = await api().patch(`/projects/${projectId}`).set(as(lead)).send({ name: 'Renamed', description: 'Now described' }).expect(200);
      expect(res.body).toMatchObject({ name: 'Renamed', description: 'Now described' });
      const cleared = await api().patch(`/projects/${projectId}`).set(as(lead)).send({ description: null }).expect(200);
      expect(cleared.body.description).toBeNull();
      await api().patch(`/projects/${projectId}`).set(as(lead)).send({}).expect(400);
    });

    it('the join code: on, replaced (old stops working), off', async () => {
      const on = projectDetailSchema.parse((await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body);
      expect(on.joinCode).toMatch(new RegExp(`^[${JOIN_CODE_ALPHABET}]{${JOIN_CODE_LENGTH}}$`));
      const first = on.joinCode!;
      const replaced = (await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body.joinCode;
      expect(replaced).not.toBe(first);

      const joiner = await createAccount(app, 'Joiner');
      await api().post('/projects/join').set(as(joiner)).send({ code: first }).expect(404);
      // Typed any way: lower case, with the dash.
      const joined = await api().post('/projects/join').set(as(joiner)).send({ code: formatJoinCode(replaced).toLowerCase() }).expect(200);
      expect(joined.body).toMatchObject({ id: projectId, role: 'COLLECTOR' });

      await api().delete(`/projects/${projectId}/join-code`).set(as(lead)).expect(204);
      const off = await api().get(`/projects/${projectId}`).set(as(lead)).expect(200);
      expect(off.body).toMatchObject({ joinCode: null, joinCodeCreatedAt: null });
      const late = await createAccount(app, 'Late');
      const refused = await api().post('/projects/join').set(as(late)).send({ code: replaced }).expect(404);
      expect(refused.body.message).toMatch(/doesn't match any project/);
      // Members who joined stay members.
      await api().get(`/projects/${projectId}`).set(as(joiner)).expect(200);
    });

    it('joining again keeps your role (a lead is never demoted by using a code)', async () => {
      const code = (await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body.joinCode;
      const res = await api().post('/projects/join').set(as(lead)).send({ code }).expect(200);
      expect(res.body.role).toBe('OWNER');
    });

    it('members: listed, promoted, demoted and removed; at least one lead always stays', async () => {
      const code = (await api().post(`/projects/${projectId}/join-code`).set(as(lead)).expect(200)).body.joinCode;
      const worker = await createAccount(app, 'Worker');
      await api().post('/projects/join').set(as(worker)).send({ code }).expect(200);

      const list = projectMemberSchema.array().parse((await api().get(`/projects/${projectId}/members`).set(as(lead)).expect(200)).body);
      expect(list.find((m) => m.userId === worker.id)).toMatchObject({ role: 'COLLECTOR', name: 'Worker', isActive: true });
      expect(JSON.stringify(list)).not.toMatch(/passwordHash|\$argon2/);

      // The only lead can't step down or be removed.
      const alone = await api().patch(`/projects/${projectId}/members/${lead.id}`).set(as(lead)).send({ role: 'COLLECTOR' }).expect(409);
      expect(alone.body.message).toBe('A project must always have at least one active research lead.');
      await api().delete(`/projects/${projectId}/members/${lead.id}`).set(as(lead)).expect(409);

      // Promote the worker; now the first lead may step down.
      await api().patch(`/projects/${projectId}/members/${worker.id}`).set(as(lead)).send({ role: 'OWNER' }).expect(200);
      await api().get(`/projects/${projectId}/members`).set(as(worker)).expect(200);
      await api().patch(`/projects/${projectId}/members/${lead.id}`).set(as(lead)).send({ role: 'COLLECTOR' }).expect(200);
      await api().get(`/projects/${projectId}/members`).set(as(lead)).expect(403);
      // Back again, by the new lead.
      await api().patch(`/projects/${projectId}/members/${lead.id}`).set(as(worker)).send({ role: 'OWNER' }).expect(200);

      // Removing: the person loses access; unknown people are 404.
      await api().delete(`/projects/${projectId}/members/${worker.id}`).set(as(lead)).expect(200);
      await api().get(`/projects/${projectId}`).set(as(worker)).expect(404);
      await api().delete(`/projects/${projectId}/members/${worker.id}`).set(as(lead)).expect(404);
      await api().patch(`/projects/${projectId}/members/${worker.id}`).set(as(lead)).send({ role: 'ADMIN' }).expect(400);
    });

    it('two leads demoting each other at the same moment still leave one lead', async () => {
      const second = await createAccount(app, 'Second lead');
      await prisma.projectMember.create({ data: { projectId, userId: second.id, role: 'OWNER' } });
      const leadsBefore = await prisma.projectMember.count({ where: { projectId, role: 'OWNER' } });
      expect(leadsBefore).toBe(2);
      // Hold the project's lock, so both requests pass the guard (both are
      // leads when they arrive) and then truly wait for each other.
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const holding = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId}::uuid FOR UPDATE`;
        await released;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const both = Promise.all([
        api().patch(`/projects/${projectId}/members/${second.id}`).set(as(lead)).send({ role: 'COLLECTOR' }).then((r) => r),
        api().patch(`/projects/${projectId}/members/${lead.id}`).set(as(second)).send({ role: 'COLLECTOR' }).then((r) => r),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      release();
      await holding;
      const results = await both;
      // The first wins; the second finds its sender is no longer a lead.
      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      expect(results.find((r) => r.status === 403)!.body.message).toBe('You are no longer a research lead of this project.');
      expect(await prisma.projectMember.count({ where: { projectId, role: 'OWNER' } })).toBe(1);
      // Restore: whoever is still a lead promotes the other back.
      const stillLead = (await prisma.projectMember.findFirstOrThrow({ where: { projectId, role: 'OWNER' } })).userId;
      const other = stillLead === lead.id ? second : lead;
      await api().patch(`/projects/${projectId}/members/${other.id}`).set(as(stillLead === lead.id ? lead : second)).send({ role: 'OWNER' }).expect(200);
    });
  });

  describe('joining by code', () => {
    it('a code that matches nothing is 404, and guessing is rate limited per IP and account', async () => {
      const guesser = await createAccount(app, 'Guesser');
      const tries = await Promise.all(
        Array.from({ length: 12 }, () => api().post('/projects/join').set(as(guesser)).send({ code: 'ZZZZ-ZZZZ' })),
      );
      const statuses = tries.map((r) => r.status);
      expect(statuses.filter((s) => s === 404)).toHaveLength(10);
      expect(statuses.filter((s) => s === 429)).toHaveLength(2);
    });

    it('needs a signed-in account and a code', async () => {
      await api().post('/projects/join').send({ code: 'ABCDEFGH' }).expect(401);
      const someone = await createAccount(app, 'Someone');
      await api().post('/projects/join').set(as(someone)).send({ code: '  ' }).expect(400);
      await api().post('/projects/join').set(as(someone)).send({}).expect(400);
    });
  });

  describe('signing up', () => {
    it('anyone can create an account, rate limited per IP', async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          api().post('/auth/register').send({ email: `signup-${i}-${Date.now()}@example.com`, password: 'a-good-password', name: `Person ${i}` }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(10);
      expect(statuses.filter((s) => s === 429)).toHaveLength(2);
      const created = results.find((r) => r.status === 201)!;
      expect(created.body.user).toMatchObject({ isPlatformOwner: false });
    });
  });

  describe('database rules', () => {
    it('one membership per person and project; codes are unique and well-formed', async () => {
      const lead = await createAccount(app, 'Rules');
      const p1 = await createProject(app, lead, 'One');
      const p2 = await createProject(app, lead, 'Two');
      await expect(prisma.projectMember.create({ data: { projectId: p1, userId: lead.id, role: 'COLLECTOR' } })).rejects.toThrow();
      const now = new Date();
      await prisma.project.update({ where: { id: p1 }, data: { joinCode: 'ABCDEFGH', joinCodeCreatedAt: now } });
      await expect(prisma.project.update({ where: { id: p2 }, data: { joinCode: 'ABCDEFGH', joinCodeCreatedAt: now } })).rejects.toThrow();
      await expect(prisma.project.update({ where: { id: p2 }, data: { joinCode: 'abc', joinCodeCreatedAt: now } })).rejects.toThrow();
      await expect(prisma.project.update({ where: { id: p2 }, data: { joinCode: 'BCDEFGHJ' } })).rejects.toThrow();
    });
  });
});
