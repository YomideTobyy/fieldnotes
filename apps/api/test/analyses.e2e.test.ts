import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  analysisViewSchema,
  QUEUES,
  redactionPreviewSchema,
  THEME_ANALYSIS_JOB,
  type AnalysisView,
  type FormDefinition,
} from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createUserAndLogin, startApp, turnOnAi, type TestAccount } from './helpers.js';

/** This file's project: every project route starts with it. */
let base = '';

const definition: FormDefinition = {
  questions: [
    { id: 'respondent', type: 'short_text', label: 'Respondent name', required: true },
    { id: 'contact', type: 'short_text', label: 'How to reach you', required: false, personal: true },
    { id: 'problems', type: 'long_text', label: 'What problems do you face?', required: false },
    { id: 'size', type: 'number', label: 'Household size', required: true },
  ],
};

describe('AI theme analyses (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let queue: Queue;
  let admin: TestAccount;
  let enumerator: TestAccount;

  const api = () => request(app.getHttpServer());
  const as = (user: { token: string }) => ({ Authorization: `Bearer ${user.token}` });
  const view = (body: unknown): AnalysisView => analysisViewSchema.parse(body);

  /** A published form; each entry becomes a submission with these answers. */
  async function formWith(answers: Record<string, unknown>[]): Promise<string> {
    const form = await api().post(`${base}/forms`).set(as(admin)).send({ title: 'Water survey' }).expect(201);
    await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(admin)).send({ schemaJson: definition }).expect(200);
    const published = await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(admin)).expect(200);
    await prisma.submission.createMany({
      data: answers.map((a, i) => ({
        id: randomUUID(),
        formVersionId: published.body.id,
        enumeratorId: enumerator.id,
        answersJson: { size: 2, ...a } as object,
        collectedAt: new Date(Date.UTC(2026, 2, 1, 8, i)),
      })),
    });
    return form.body.id;
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
    await turnOnAi(app, admin.projectId);
    enumerator = await createUserAndLogin(app, 'ENUMERATOR');
    queue = new Queue(QUEUES.analysis, { connection: { url: process.env.REDIS_URL! }, prefix: process.env.QUEUE_PREFIX });
  });

  afterAll(async () => {
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await queue?.close();
    await app?.close();
  });

  it('every analysis route is ADMIN only', async () => {
    const formId = randomUUID();
    const routes: [string, string][] = [
      ['post', `${base}/forms/${formId}/analyses`],
      ['get', `${base}/forms/${formId}/questions/problems/redaction-preview`],
      ['get', `${base}/analyses`],
      ['get', `${base}/analyses/${randomUUID()}`],
    ];
    for (const [method, path] of routes) {
      await api()[method as 'get'](path).expect(401);
      await api()[method as 'get'](path).set(as(enumerator)).expect(403);
    }
  });

  describe('GET /forms/:formId/questions/:questionId/redaction-preview', () => {
    it('shows exactly what would be sent, with personal details removed, and sends nothing', async () => {
      const formId = await formWith([
        { respondent: 'Thandiwe Mokoena', contact: '082 123 4567', problems: 'Thandiwe here: the tap is far. Call 082 123 4567.' },
        { respondent: 'Sipho', problems: 'Ask Test ENUMERATOR, or sipho@example.com' },
        { respondent: 'Lerato', problems: '   ' },
      ]);
      const res = await api().get(`${base}/forms/${formId}/questions/problems/redaction-preview`).set(as(admin)).expect(200);
      const preview = redactionPreviewSchema.parse(res.body);
      expect(preview.questionLabel).toBe('What problems do you face?');
      expect(preview.answersAvailable).toBe(2);
      expect(preview.samples.map((s) => s.redacted)).toEqual([
        'Ask [NAME], or [EMAIL]',
        '[NAME] here: the tap is far. Call [PHONE].',
      ]);
      expect(preview.samples[1]!.original).toBe('Thandiwe here: the tap is far. Call 082 123 4567.');
      expect(preview.redactions).toEqual({ email: 1, url: 0, phone: 1, idNumber: 0, name: 2 });
      expect(await queue.count()).toBe(0);

      const one = await api().get(`${base}/forms/${formId}/questions/problems/redaction-preview?limit=1`).set(as(admin)).expect(200);
      expect(one.body.samples).toHaveLength(1);
      await api().get(`${base}/forms/${formId}/questions/problems/redaction-preview?limit=0`).set(as(admin)).expect(400);
    });
  });

  describe('POST /forms/:formId/analyses', () => {
    it('creates a QUEUED analysis and queues its job (202); asking again returns it (200)', async () => {
      const formId = await formWith([{ respondent: 'A', problems: 'The tap is far' }]);
      const res = await api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(202);
      const created = view(res.body);
      expect(created).toMatchObject({
        formId,
        formTitle: 'Water survey',
        questionId: 'problems',
        questionLabel: 'What problems do you face?',
        status: 'QUEUED',
        requestedBy: { id: admin.id, name: 'Test ADMIN' },
        result: null,
        redactions: null,
      });
      const job = await queue.getJob(created.id);
      expect(job?.name).toBe(THEME_ANALYSIS_JOB);
      expect(job?.data).toEqual({ analysisId: created.id });

      const again = await api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(200);
      expect(again.body.id).toBe(created.id);
    });

    it('requests arriving at the same moment still make only one analysis', async () => {
      const formId = await formWith([{ respondent: 'A', problems: 'x' }]);
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({ questionId: 'problems' }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 202]);
      expect(await prisma.analysis.count({ where: { formId } })).toBe(1);
    });

    it('refuses questions that must not or cannot be analysed', async () => {
      const formId = await formWith([{ respondent: 'A', contact: 'x', problems: 'y' }]);
      const post = (questionId: string) =>
        api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({ questionId });

      const personal = await post('respondent').expect(400);
      expect(personal.body.message).toMatch(/holds personal details/);
      await post('contact').expect(400); // marked personal: true
      expect((await post('size').expect(400)).body.message).toBe(
        'Only text questions (short_text, long_text) can be analysed.',
      );
      await post('missing').expect(404);
      await api().post(`${base}/forms/${randomUUID()}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(404);
      await api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({}).expect(400);
      // The preview refuses the same questions.
      await api().get(`${base}/forms/${formId}/questions/respondent/redaction-preview`).set(as(admin)).expect(400);
    });

    it('409 when there is nothing to analyse yet', async () => {
      const noAnswers = await formWith([{ respondent: 'A', problems: '  ' }]);
      const res = await api().post(`${base}/forms/${noAnswers}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(409);
      expect(res.body.message).toBe('This question has no answers yet, so there is nothing to analyse.');

      const draft = await api().post(`${base}/forms`).set(as(admin)).send({ title: 'Draft' }).expect(201);
      await api().post(`${base}/forms/${draft.body.id}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(409);
    });
  });

  describe('GET /analyses and GET /analyses/:id', () => {
    it('lists newest first and shows the stored result', async () => {
      const formId = await formWith([{ respondent: 'A', problems: 'The tap is far' }]);
      const created = view(
        (await api().post(`${base}/forms/${formId}/analyses`).set(as(admin)).send({ questionId: 'problems' }).expect(202)).body,
      );
      // What the worker stores when it finishes (the worker has its own tests).
      const submission = await prisma.submission.findFirstOrThrow({ where: { formVersion: { formId } } });
      await prisma.analysis.update({
        where: { id: created.id },
        data: {
          status: 'SUCCEEDED',
          startedAt: new Date(),
          finishedAt: new Date(),
          snapshotAt: new Date(),
          attempts: 1,
          answersAvailable: 1,
          answersAnalysed: 1,
          redactions: { email: 0, url: 0, phone: 0, idNumber: 0, name: 0 },
          model: 'claude-opus-5-5',
          resultJson: {
            summary: 'Distance.',
            themes: [{ title: 'Far', description: 'd', answerCount: 1, submissionIds: [submission.id], quotes: ['tap is far'] }],
          },
        },
      });

      const one = view((await api().get(`${base}/analyses/${created.id}`).set(as(admin)).expect(200)).body);
      expect(one).toMatchObject({ status: 'SUCCEEDED', model: 'claude-opus-5-5', answersAnalysed: 1 });
      expect(one.result?.themes[0]).toMatchObject({ title: 'Far', answerCount: 1, quotes: ['tap is far'] });

      const list = await api().get(`${base}/analyses?formId=${formId}`).set(as(admin)).expect(200);
      expect(list.body.map((a: AnalysisView) => a.id)).toEqual([created.id]);
      await api().get(`${base}/analyses/${randomUUID()}`).set(as(admin)).expect(404);
      await api().get(`${base}/analyses?limit=500`).set(as(admin)).expect(400);
    });
  });
});
