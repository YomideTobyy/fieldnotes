import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { aiConfig, platformAiSchema, projectAiSchema, QUEUES, type FormDefinition } from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from '../src/ai/ai.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, TEST_AI, type TestAccount } from './helpers.js';

// Phase 10: AI themes are off until the platform owner AND a research lead of
// the project turn them on. Enforced here, whatever the screens show.
describe('AI switches (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let queue: Queue;
  let ai: AiService;
  let owner: TestAccount;
  let lead: TestAccount;
  let worker: TestAccount;
  let projectId = '';
  let formId = '';
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });

  const definition: FormDefinition = {
    questions: Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, type: 'long_text' as const, label: `Question ${i}`, required: false })),
  };
  const setPlatform = (body: object, who = owner) => api().patch('/admin/ai').set(as(who)).send(body);
  const setProject = (body: object, who = lead) => api().put(`/projects/${projectId}/ai`).set(as(who)).send(body);
  const status = async (who = lead) => projectAiSchema.strict().parse((await api().get(`/projects/${projectId}/ai`).set(as(who)).expect(200)).body);
  const analyse = (questionId = 'q0') => api().post(`/projects/${projectId}/forms/${formId}/analyses`).set(as(lead)).send({ questionId });
  const CONFIRM = { enabled: true, provider: 'openai', confirmed: true };

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    ai = app.get(AiService);
    queue = new Queue(QUEUES.analysis, { connection: { url: process.env.REDIS_URL! }, prefix: process.env.QUEUE_PREFIX });
    owner = await createAccount(app, 'Platform owner');
    await prisma.user.update({ where: { id: owner.id }, data: { isPlatformOwner: true } });
    lead = await createAccount(app, 'Lindiwe Lead');
    worker = await createAccount(app, 'Wale Worker');
    // As the migration left it: everything off.
    expect(await prisma.platformSettings.findMany()).toMatchObject([{ id: 1, aiEnabled: false, aiDailyLimit: 5 }]);
  });

  /** A fresh project with one answer to each question, everything as after an upgrade: off. */
  beforeEach(async () => {
    ai.config = { ...TEST_AI };
    await prisma.platformSettings.update({ where: { id: 1 }, data: { aiEnabled: false, aiDailyLimit: 5 } });
    projectId = await createProject(app, lead, 'Switch study');
    await addMember(app, projectId, worker.id, 'COLLECTOR');
    const base = `/projects/${projectId}`;
    formId = (await api().post(`${base}/forms`).set(as(lead)).send({ title: 'Survey' }).expect(201)).body.id;
    await api().put(`${base}/forms/${formId}/versions/1`).set(as(lead)).send({ schemaJson: definition }).expect(200);
    const version = await api().post(`${base}/forms/${formId}/versions/1/publish`).set(as(lead)).expect(200);
    await prisma.submission.create({
      data: {
        id: randomUUID(),
        formVersionId: version.body.id,
        enumeratorId: worker.id,
        answersJson: Object.fromEntries(definition.questions.map((q) => [q.id, 'Too far'])),
        collectedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await queue?.close();
    await app?.close();
  });

  describe('the platform switch', () => {
    it('is off on a new server; only the platform owner can see or change it', async () => {
      const fresh = platformAiSchema.strict().parse((await api().get('/admin/ai').set(as(owner)).expect(200)).body);
      expect(fresh).toMatchObject({ enabled: false, dailyLimit: 5, provider: 'openai', model: 'gpt-test', keyConfigured: true });
      for (const who of [lead, worker]) {
        await api().get('/admin/ai').set(as(who)).expect(403);
        await setPlatform({ enabled: true }, who).expect(403);
        await setPlatform({ dailyLimit: 100 }, who).expect(403);
      }
      await api().patch('/admin/ai').send({ enabled: true }).expect(401);
      expect((await setPlatform({ enabled: true }).expect(200)).body.enabled).toBe(true);
      expect((await prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } })).updatedById).toBe(owner.id);
    });

    it('cannot be turned on without a key, and says which setting is missing', async () => {
      ai.config = { ...TEST_AI, keyConfigured: false };
      const res = await setPlatform({ enabled: true }).expect(409);
      expect(res.body.message).toMatch(/no AI key is set.*OPENAI_API_KEY/);
      expect((await api().get('/admin/ai').set(as(owner)).expect(200)).body).toMatchObject({ enabled: false, keyConfigured: false });
      // Off and the limit can still be changed.
      await setPlatform({ enabled: false, dailyLimit: 3 }).expect(200);
    });

    it('accepts a limit from 1 to 100, and nothing else', async () => {
      for (const dailyLimit of [0, -1, 101, 2.5, '7', null]) await setPlatform({ dailyLimit }).expect(400);
      for (const body of [{}, { provider: 'anthropic' }, { enabled: 'yes' }, { enabled: true, key: 'x' }]) await setPlatform(body).expect(400);
      expect((await setPlatform({ dailyLimit: 12 }).expect(200)).body).toMatchObject({ dailyLimit: 12, enabled: false });
    });
  });

  describe("a project's switch", () => {
    beforeEach(async () => void (await setPlatform({ enabled: true }).expect(200)));

    it('is off until a research lead confirms; the record is visible to every member', async () => {
      expect(await status(worker)).toMatchObject({ enabled: false, block: 'project_off', serverReady: true, record: [] });
      // Without the tick, or for another service than the server's: refused.
      for (const body of [{ enabled: true }, { enabled: true, provider: 'openai' }, { ...CONFIRM, confirmed: false }, { ...CONFIRM, confirmed: 'true' }]) {
        await setProject(body).expect(400);
      }
      await setProject({ ...CONFIRM, provider: 'anthropic' }).expect(409);
      expect((await status()).enabled).toBe(false);

      await setProject(CONFIRM).expect(200);
      await setProject(CONFIRM).expect(200); // again: nothing new to record
      const seen = await status(worker);
      expect(seen).toMatchObject({ enabled: true, block: null });
      expect(seen.record).toEqual([
        {
          id: expect.any(String),
          enabled: true,
          providerName: 'OpenAI',
          statement:
            'Participant answers, notes and transcripts, with recognised personal details removed, will be sent to OpenAI. My consent forms and ethics approval allow this.',
          by: { id: lead.id, name: 'Lindiwe Lead' },
          at: expect.any(String),
        },
      ]);
      await setProject({ enabled: false }).expect(200);
      await setProject({ enabled: false }).expect(200);
      expect((await status()).record.map((r) => [r.enabled, r.statement === null])).toEqual([[false, true], [true, false]]);
    });

    it('only research leads of the project can change it: not field workers, not the platform owner', async () => {
      for (const body of [CONFIRM, { enabled: false }]) {
        await setProject(body, worker).expect(403);
        await setProject(body, owner).expect(404);
      }
      await api().get(`/projects/${projectId}/ai`).set(as(owner)).expect(404);
      expect((await status()).record).toEqual([]);
    });

    it('field workers are stopped at the door, not only by the check under the lock', async () => {
      const refused = await setProject(CONFIRM, worker).expect(403);
      expect(refused.body.message).not.toMatch(/no longer/);
    });

    it('someone demoted while their request waited changes nothing', async () => {
      // As if the guard had let them in as a research lead a moment earlier.
      const stale = { projectId, userId: worker.id, role: 'OWNER' } as const;
      await expect(ai.updateProject(stale, { enabled: true, provider: 'openai', confirmed: true })).rejects.toThrow(/no longer a research lead/);
      expect((await status()).enabled).toBe(false);
    });

    it('the platform owner as a field worker of the project is only a field worker', async () => {
      await setPlatform({ enabled: true }).expect(200);
      await addMember(app, projectId, owner.id, 'COLLECTOR');
      await setProject(CONFIRM, owner).expect(403);
      expect((await status()).enabled).toBe(false);
    });

    it('the record is always whole, keeps the name as it was, and cannot be flooded', async () => {
      await setPlatform({ enabled: true }).expect(200);
      await setProject(CONFIRM).expect(200);
      await prisma.user.update({ where: { id: lead.id }, data: { name: 'Renamed Later' } });
      for (let i = 0; i < 9; i += 1) {
        await setProject({ enabled: false }).expect(200);
        await setProject(CONFIRM).expect(200);
      }
      await setProject({ enabled: false }).expect(200); // turning off always works
      await setProject(CONFIRM).expect(429);
      const { record } = await status();
      expect(record).toHaveLength(20);
      expect(record.at(-1)).toMatchObject({ enabled: true, by: { id: lead.id, name: 'Lindiwe Lead' } });
      await prisma.user.update({ where: { id: lead.id }, data: { name: 'Lindiwe Lead' } });
    });

    it('cannot be turned on while the platform switch is off', async () => {
      await setPlatform({ enabled: false }).expect(200);
      expect((await setProject(CONFIRM).expect(409)).body.message).toMatch(/turned off on this server/);
    });

    it('the record cannot be changed or removed, not even in the database', async () => {
      await setProject(CONFIRM).expect(200);
      await expect(prisma.projectAiRecord.updateMany({ where: { projectId }, data: { enabled: false } })).rejects.toThrow(/append-only/);
      await expect(prisma.projectAiRecord.deleteMany({ where: { projectId } })).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`TRUNCATE "ProjectAiRecord"`).rejects.toThrow();
      // Turning on without the confirmed words can't be stored either.
      await expect(prisma.projectAiRecord.create({ data: { projectId, userId: lead.id, userName: 'Lindiwe Lead', enabled: true, provider: 'openai' } })).rejects.toThrow();
    });
  });

  describe('starting an analysis', () => {
    let guideId = '';
    /** An interview guide with one interview, so that an interview question could be analysed too. */
    async function withInterview() {
      const guide = await prisma.form.create({
        data: {
          projectId,
          title: 'Guide',
          kind: 'INTERVIEW_GUIDE',
          createdById: lead.id,
          versions: { create: { version: 1, schemaJson: definition, publishedAt: new Date() } },
        },
        include: { versions: true },
      });
      guideId = guide.id;
      await prisma.participant.create({
        data: {
          id: randomUUID(), projectId, code: 'WW-001', createdById: worker.id, consentDate: new Date('2026-12-01'), recordingConsent: true, createdAt: new Date(),
          interviews: {
            create: {
              id: randomUUID(), formVersionId: guide.versions[0]!.id, interviewerId: worker.id, startedAt: new Date(), endedAt: new Date(),
              entriesJson: [{ key: 'q1', questionId: 'q0', parentKey: null, prompt: null, notes: 'Far away' }],
            },
          },
        },
      });
    }
    // All three kinds of analysis.
    const starts = () => [
      () => analyse(),
      () => api().post(`/projects/${projectId}/analyses/interview-question`).set(as(lead)).send({ formId: guideId, questionId: 'q0' }),
      () => api().post(`/projects/${projectId}/analyses/project`).set(as(lead)),
    ];

    it('is refused with a clear message unless both switches are on', async () => {
      await withInterview();
      for (const start of starts()) expect((await start().expect(403)).body.message).toMatch(/turned off on this server by the platform owner/);
      await setPlatform({ enabled: true }).expect(200);
      for (const start of starts()) expect((await start().expect(403)).body.message).toMatch(/turned off for this project/);
      expect(await prisma.analysis.count({ where: { projectId } })).toBe(0);

      await setProject(CONFIRM).expect(200);
      const [created] = await Promise.all(starts().map(async (start) => (await start().expect(202)).body));
      expect(await queue.getJob(created.id)).toBeDefined();

      // Either one off again: refused, but what exists stays readable.
      await setPlatform({ enabled: false }).expect(200);
      await analyse('q1').expect(403);
      await analyse('q0').expect(403); // not even the one in progress is "started" again
      await setPlatform({ enabled: true }).expect(200);
      await setProject({ enabled: false }).expect(200);
      await analyse('q1').expect(403);
      expect((await api().get(`/projects/${projectId}/analyses`).set(as(lead)).expect(200)).body).toHaveLength(3);
      await api().get(`/projects/${projectId}/analyses/${created.id}`).set(as(lead)).expect(200);
      // The preview sends nothing, so it works: it shows what WOULD be sent.
      await api().get(`/projects/${projectId}/forms/${formId}/questions/q0/redaction-preview`).set(as(lead)).expect(200);
    });

    it('is refused when the server has no key, or uses a service the project did not confirm', async () => {
      await setPlatform({ enabled: true }).expect(200);
      await setProject(CONFIRM).expect(200);
      ai.config = { ...TEST_AI, keyConfigured: false };
      expect((await analyse().expect(403)).body.message).toMatch(/no AI key/);
      ai.config = { ...TEST_AI, provider: 'anthropic', providerName: 'Anthropic', model: 'claude-test' };
      expect((await analyse().expect(403)).body.message).toMatch(/now uses Anthropic/);
      expect(await status()).toMatchObject({ block: 'provider_changed', enabled: true });
      // Confirming the new service makes it work again, and is recorded as such.
      await setProject({ ...CONFIRM, provider: 'anthropic' }).expect(200);
      await analyse().expect(202);
      expect((await status()).record.map((r) => r.providerName)).toEqual(['Anthropic', 'OpenAI']);
    });

    it('stops at the daily limit, also for requests arriving together; another project has its own', async () => {
      await setPlatform({ enabled: true, dailyLimit: 2 }).expect(200);
      await setProject(CONFIRM).expect(200);
      const replies = await Promise.all(['q0', 'q1', 'q2', 'q3', 'q4'].map((q) => analyse(q)));
      expect(replies.map((r) => r.status).sort()).toEqual([202, 202, 429, 429, 429]);
      expect(replies.find((r) => r.status === 429)!.body.message).toMatch(/limit of 2 AI analyses in 24 hours/);
      expect(await status()).toMatchObject({ usedToday: 2, dailyLimit: 2, block: 'daily_limit' });

      // One that failed before anything was sent gives its place back; one that was sent doesn't.
      const [first, second] = await prisma.analysis.findMany({ where: { projectId } });
      await prisma.analysis.update({ where: { id: first!.id }, data: { status: 'FAILED', startedAt: new Date() } });
      await analyse('q5').expect(429);
      await prisma.analysis.update({ where: { id: second!.id }, data: { status: 'FAILED', startedAt: null } });
      await analyse('q5').expect(202);
      // Yesterday's don't count.
      await prisma.analysis.update({ where: { id: first!.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
      expect((await status()).usedToday).toBe(1);

      const otherProject = await createProject(app, lead, 'Another study');
      const other = await api().get(`/projects/${otherProject}/ai`).set(as(lead)).expect(200);
      expect(other.body.usedToday).toBe(0);
    });
  });

  it('the limit is counted while nobody else can start one: a request waits for the project', async () => {
    await setPlatform({ enabled: true }).expect(200);
    await setProject(CONFIRM).expect(200);
    let waiting!: Promise<request.Response>;
    await prisma.$transaction(async (tx) => {
      // As another request that is still counting. (Not FOR UPDATE: that would
      // also hold up the new row itself, and prove nothing about the count.)
      await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId}::uuid FOR NO KEY UPDATE`;
      waiting = analyse('q0').then((reply) => reply);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(await prisma.analysis.count({ where: { projectId } })).toBe(0);
    });
    expect((await waiting).status).toBe(202);
  });

  it('never shows the key, or anything from it, anywhere', async () => {
    ai.config = aiConfig({ OPENAI_API_KEY: 'sk-test-THIS-IS-THE-KEY-123456' });
    expect(ai.config.keyConfigured).toBe(true);
    const bodies = [
      (await api().get('/admin/ai').set(as(owner)).expect(200)).body,
      (await setPlatform({ enabled: true }).expect(200)).body,
      (await api().get(`/projects/${projectId}/ai`).set(as(lead)).expect(200)).body,
      (await setProject(CONFIRM).expect(200)).body,
    ];
    for (const body of [...bodies, ai.config]) expect(JSON.stringify(body)).not.toMatch(/THIS-IS-THE-KEY|sk-test/);
  });
});
