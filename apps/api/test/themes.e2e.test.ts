import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  analysisResultSchema,
  analysisViewSchema,
  QUEUES,
  themePreviewSchema,
  type AnalysisView,
  type FormDefinition,
} from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, turnOnAi, type TestAccount } from './helpers.js';

// Phase 7: themes of one interview question (across its interviews) and of
// everything in a project. Starting them and previewing what they would send;
// the AI step itself is the worker's (tested there with a fake model).

const guide: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'How did you come to Cape Town?', required: false },
    { id: 'work', type: 'long_text', label: 'How do you make a living?', required: false },
  ],
};
const survey: FormDefinition = { questions: [{ id: 'hopes', type: 'long_text', label: 'Your hopes', required: false }] };

describe('theme analyses of interviews and projects (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let queue: Queue;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });
  const view = (body: unknown): AnalysisView => analysisViewSchema.parse(body);

  let lead: TestAccount;
  let worker: TestAccount;
  let projectId: string;
  let base: string;
  let guideFormId: string;
  let surveyFormId: string;
  let participantId: string;
  // Project B, for isolation.
  let leadB: TestAccount;
  let projectB: string;

  async function published(owner: TestAccount, project: string, title: string, definition: FormDefinition, kind = 'SURVEY') {
    const form = await api().post(`/projects/${project}/forms`).set(as(owner)).send({ title, kind }).expect(201);
    await api().put(`/projects/${project}/forms/${form.body.id}/versions/1`).set(as(owner)).send({ schemaJson: definition }).expect(200);
    const version = await api().post(`/projects/${project}/forms/${form.body.id}/versions/1/publish`).set(as(owner)).expect(200);
    return { formId: form.body.id as string, versionId: version.body.id as string };
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    queue = new Queue(QUEUES.analysis, { connection: { url: process.env.REDIS_URL! }, prefix: process.env.QUEUE_PREFIX });
    lead = await createAccount(app, 'Lead');
    worker = await createAccount(app, 'Taiwo Ojo');
    projectId = await createProject(app, lead, 'Livelihoods');
    base = `/projects/${projectId}`;
    await turnOnAi(app, projectId);
    await addMember(app, projectId, worker.id, 'COLLECTOR');
    await api().patch(`${base}/members/${worker.id}`).set(as(lead)).send({ participantPrefix: 'TO' }).expect(200);
    const g = await published(lead, projectId, 'Guide', guide, 'INTERVIEW_GUIDE');
    guideFormId = g.formId;
    const s = await published(lead, projectId, 'Survey', survey);
    surveyFormId = s.formId;

    participantId = randomUUID();
    await api()
      .post('/sync/participants')
      .set(as(worker))
      .send({ participants: [{ id: participantId, projectId, code: 'TO-001', consentDate: '2026-11-20', recordingConsent: true, createdAt: new Date().toISOString() }] })
      .expect(200);
    const audio = Buffer.from('voice');
    const interviewId = randomUUID();
    await api()
      .post('/sync/interviews')
      .set(as(worker))
      .send({
        interviews: [
          {
            id: interviewId,
            participantId,
            formVersionId: g.versionId,
            startedAt: '2026-11-24T09:00:00.000Z',
            endedAt: '2026-11-24T09:30:00.000Z',
            entries: [{ key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: 'Came by road; Taiwo Ojo noted it' }],
            recordings: [{ id: randomUUID(), entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 1000, byteSize: audio.length, sha256: createHash('sha256').update(audio).digest('hex') }],
          },
        ],
      })
      .expect(200);
    await api().put(`${base}/interviews/${interviewId}/transcript`).set(as(lead)).send({ text: 'Participant: I came by road through Joburg.', baseUpdatedAt: null }).expect(200);
    await api()
      .post('/sync/submissions')
      .set(as(worker))
      .send({ submissions: [{ id: randomUUID(), formVersionId: s.versionId, participantId, answers: { hopes: 'My own shop' }, collectedAt: new Date().toISOString() }] })
      .expect(200);

    leadB = await createAccount(app, 'Lead B');
    projectB = await createProject(app, leadB, 'Other study');
  });
  beforeEach(() => app.get(RateLimiter).clear());
  afterAll(async () => {
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await queue?.close();
    await app?.close();
  });

  it('previews what an interview-question analysis would send (notes, transcript, names removed), sending nothing', async () => {
    const before = await prisma.analysis.count({ where: { projectId } });
    const res = await api().get(`${base}/forms/${guideFormId}/questions/arrival/theme-preview`).set(as(lead)).expect(200);
    const preview = themePreviewSchema.parse(res.body);
    expect(preview).toMatchObject({ scope: 'INTERVIEW_QUESTION', label: 'How did you come to Cape Town?', documentsAvailable: 1, documentsSent: 1, documentsShortened: 0 });
    expect(preview.samples[0]!.participantCode).toBe('TO-001');
    expect(preview.samples[0]!.redacted).toContain('Came by road; [NAME] noted it');
    expect(preview.samples[0]!.redacted).toContain('I came by road through Joburg.');
    expect(preview.redactions.name).toBe(1);
    expect(await prisma.analysis.count({ where: { projectId } })).toBe(before);
    expect(await queue.count()).toBe(0);
  });

  it('previews a whole-project analysis: one item per participant with their survey and interview', async () => {
    const preview = themePreviewSchema.parse((await api().get(`${base}/theme-preview`).set(as(lead)).expect(200)).body);
    expect(preview).toMatchObject({ scope: 'PROJECT', label: 'Everything in the project', documentsAvailable: 1 });
    expect(preview.samples[0]!.redacted).toMatch(/Your hopes: My own shop[\s\S]*I came by road through Joburg/);
  });

  it('starts an interview-question analysis (202, queued once); asking again returns it (200)', async () => {
    const created = view((await api().post(`${base}/analyses/interview-question`).set(as(lead)).send({ formId: guideFormId, questionId: 'arrival' }).expect(202)).body);
    expect(created).toMatchObject({ scope: 'INTERVIEW_QUESTION', formId: guideFormId, formTitle: 'Guide', questionId: 'arrival', questionLabel: 'How did you come to Cape Town?', status: 'QUEUED', participants: [] });
    expect(await queue.getJob(created.id)).toBeTruthy();
    const again = view((await api().post(`${base}/analyses/interview-question`).set(as(lead)).send({ formId: guideFormId, questionId: 'arrival' }).expect(200)).body);
    expect(again.id).toBe(created.id);
    // Listed with the project's analyses, and by kind.
    const listed = (await api().get(`${base}/analyses?scope=INTERVIEW_QUESTION`).set(as(lead)).expect(200)).body as AnalysisView[];
    expect(listed.map((a) => a.id)).toEqual([created.id]);
  });

  it('starts a whole-project analysis; its finished themes name the participants by code', async () => {
    const created = view((await api().post(`${base}/analyses/project`).set(as(lead)).expect(202)).body);
    expect(created).toMatchObject({ scope: 'PROJECT', formId: null, formTitle: null, questionId: null, questionLabel: 'Everything in the project' });
    // As the worker would leave it (tested there): themes linked to participants.
    // One id is a real participant of another project: never shown here.
    const elsewhere = await prisma.participant.create({
      data: { id: randomUUID(), projectId: projectB, code: 'ZZ-001', createdById: leadB.id, consentDate: new Date('2026-11-20'), recordingConsent: false, createdAt: new Date() },
    });
    await prisma.analysis.update({
      where: { id: created.id },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        snapshotAt: new Date(),
        redactions: { email: 0, url: 0, phone: 0, idNumber: 0, name: 0 },
        model: 'gpt-test',
        answersAvailable: 1,
        answersAnalysed: 1,
        documentsShortened: 0,
        resultJson: analysisResultSchema.parse({
          summary: 'S',
          themes: [{ title: 'Road', description: 'D', answerCount: 1, submissionIds: [], participantIds: [participantId, elsewhere.id, randomUUID()], quotes: [] }],
        }),
      },
    });
    const done = view((await api().get(`${base}/analyses/${created.id}`).set(as(lead)).expect(200)).body);
    // An id that isn't one of this project's participants is never shown.
    expect(done.participants).toEqual([{ id: participantId, code: 'TO-001' }]);
  });

  it('refuses what cannot be analysed, with reasons', async () => {
    const post = (body: object) => api().post(`${base}/analyses/interview-question`).set(as(lead)).send(body);
    expect((await post({ formId: surveyFormId, questionId: 'hopes' }).expect(400)).body.message).toMatch(/is a survey/);
    await post({ formId: guideFormId, questionId: 'nope' }).expect(404);
    expect((await post({ formId: guideFormId, questionId: 'work' }).expect(409)).body.message).toMatch(/nothing to analyse/);
    await post({ formId: randomUUID(), questionId: 'arrival' }).expect(404);
    await post({ formId: guideFormId }).expect(400);
    // An empty project has nothing to analyse.
    await api().post(`/projects/${projectB}/analyses/project`).set(as(leadB)).expect(409);
  });

  it('research leads only; other projects get 404 for everything', async () => {
    await api().get(`${base}/theme-preview`).set(as(worker)).expect(403);
    await api().post(`${base}/analyses/project`).set(as(worker)).expect(403);
    await api().get(`${base}/theme-preview`).set(as(leadB)).expect(404);
    await api().post(`${base}/analyses/project`).set(as(leadB)).expect(404);
    // Through their own project, with A's guide: not found.
    await api().get(`/projects/${projectB}/forms/${guideFormId}/questions/arrival/theme-preview`).set(as(leadB)).expect(404);
    await api().post(`/projects/${projectB}/analyses/interview-question`).set(as(leadB)).send({ formId: guideFormId, questionId: 'arrival' }).expect(404);
    const listB = (await api().get(`/projects/${projectB}/analyses`).set(as(leadB)).expect(200)).body as AnalysisView[];
    expect(listB).toEqual([]);
    const someA = (await prisma.analysis.findFirstOrThrow({ where: { projectId } })).id;
    await api().get(`/projects/${projectB}/analyses/${someA}`).set(as(leadB)).expect(404);
  });
});
