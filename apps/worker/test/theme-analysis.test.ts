import { randomUUID } from 'node:crypto';
import { prepareAnalysisInput, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { analysisResultSchema, QUEUES, THEME_ANALYSIS_JOB, type FormDefinition } from '@fieldnotes/shared';
import { Queue, UnrecoverableError } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ThemeModelError, type ThemeModel, type ThemeModelInput, type ThemeModelOutput } from '../src/ai/theme-model.js';
import type { JobContext } from '../src/job-handler.js';
import { buildHandlers } from '../src/jobs/index.js';
import { checkedResult, themeAnalysisJob } from '../src/jobs/theme-analysis.js';
import { silentLogger } from '../src/logger.js';
import { startWorkers, type RunningWorkers } from '../src/worker.js';
import { connectRedis, deleteKeys, redisUrl, settled, testPrefix } from './redis.js';

const definition: FormDefinition = {
  questions: [
    { id: 'respondent', type: 'short_text', label: 'Respondent name', required: true },
    { id: 'contact', type: 'short_text', label: 'Best way to reach you', required: false, personal: true },
    { id: 'problems', type: 'long_text', label: 'What problems do you face getting water?', required: false },
    { id: 'size', type: 'number', label: 'Household size', required: true },
  ],
};

/** A fake AI model: remembers what it was sent, answers what the test says. */
function fakeModel(reply: (input: ThemeModelInput) => Partial<ThemeModelOutput> | Error) {
  const received: ThemeModelInput[] = [];
  const model: ThemeModel = {
    async analyse(input) {
      received.push(input);
      const r = reply(input);
      if (r instanceof Error) throw r;
      return { summary: 'S', themes: [], model: 'claude-opus-5-5', inputTokens: 100, outputTokens: 20, ...r };
    },
  };
  return { model, received };
}

const context = (attempt: number, maxAttempts: number): JobContext => ({
  jobId: 'direct',
  attempt,
  maxAttempts,
  signal: new AbortController().signal,
  log: silentLogger,
});

describe('theme analysis jobs (real Postgres test database)', () => {
  let db: PrismaClient;
  let adminId: string;
  let enumeratorId: string;

  /** A published form whose submissions answer `problems` with these texts. */
  async function formWith(answers: { problems: string | number | string[] | undefined; respondent?: string; contact?: string }[]) {
    const form = await db.form.create({ data: { title: 'Water survey', createdById: adminId, projectId: (await db.project.create({ data: { name: 'Test project' } })).id } });
    const version = await db.formVersion.create({
      data: { formId: form.id, version: 1, schemaJson: definition, publishedAt: new Date() },
    });
    const start = Date.parse('2026-03-01T08:00:00Z');
    await db.submission.createMany({
      data: answers.map((a, i) => ({
        id: randomUUID(),
        formVersionId: version.id,
        enumeratorId,
        answersJson: { respondent: a.respondent ?? `Person ${i}`, contact: a.contact, problems: a.problems, size: 3 },
        collectedAt: new Date(start + i * 60_000),
      })),
    });
    return form.id;
  }

  async function newAnalysis(formId: string, questionId = 'problems') {
    const { projectId } = await db.form.findUniqueOrThrow({ where: { id: formId }, select: { projectId: true } });
    return db.analysis.create({
      data: { projectId, target: `${formId}:${questionId}`, formId, questionId, questionLabel: 'What problems do you face getting water?', requestedById: adminId },
    });
  }

  beforeAll(async () => {
    db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!));
    adminId = (await db.user.create({
      data: { email: `admin-${randomUUID()}@example.com`, passwordHash: 'x', name: 'Ada Lovelace' },
    })).id;
    enumeratorId = (await db.user.create({
      data: { email: `enum-${randomUUID()}@example.com`, passwordHash: 'x', name: 'Eno Mabaso' },
    })).id;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  // -------------------------------------------------------------------------
  it('sends only redacted answers, then stores a checked result', async () => {
    const formId = await formWith([
      { respondent: 'Thandiwe Mokoena', contact: 'thandi@example.com', problems: 'The tap is 3 km away. Thandiwe here, call 082 123 4567.' },
      { respondent: 'Sipho Ndlovu', contact: '+27 71 555 0101', problems: 'Water is dirty after rain.\nEno Mabaso saw it too; Sipho can show you.' },
      { respondent: 'Lerato', problems: 'The tap is far and water is dirty. Mail me: lerato@mail.co.za' },
    ]);
    const analysis = await newAnalysis(formId);
    const { model, received } = fakeModel(() => ({
      summary: '  Distance and quality.  ',
      model: 'claude-opus-4-8',
      inputTokens: 900,
      outputTokens: 120,
      themes: [
        // Answer numbers are 1 = newest. 99 does not exist; 2 twice counts once.
        { title: 'Dirty water', description: 'Quality.', answers: [2, 2, 1, 99], quotes: ['"water is dirty."', 'Water is dirty after rain.', 'boiled it twice'] },
        { title: 'Distance', description: 'Far taps.', answers: [1, 3], quotes: ['The tap is far', 'The tap is 3 km away.'] },
        { title: 'Nothing valid', description: '-', answers: [0, 42], quotes: [] },
      ],
    }));

    await themeAnalysisJob({ db, themeModel: model }).run({ analysisId: analysis.id }, context(1, 3));

    // What left the server: no names, phone numbers or emails; placeholders instead.
    expect(received).toHaveLength(1);
    const sent = received[0]!;
    expect(sent.questionLabel).toBe('What problems do you face getting water?');
    expect(sent.answers).toEqual([
      'The tap is far and water is dirty. Mail me: [EMAIL]',
      'Water is dirty after rain. [NAME] saw it too; [NAME] can show you.',
      'The tap is 3 km away. [NAME] here, call [PHONE].',
    ]);
    const everything = JSON.stringify(sent);
    for (const secret of ['Thandiwe', 'Mokoena', 'Sipho', 'Eno', 'Mabaso', 'Lerato', '082', 'thandi@', 'lerato@', '+27']) {
      expect(everything, secret).not.toContain(secret);
    }

    const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    expect(row).toMatchObject({
      status: 'SUCCEEDED',
      attempts: 1,
      answersAvailable: 3,
      answersAnalysed: 3,
      model: 'claude-opus-4-8',
      inputTokens: 900,
      outputTokens: 120,
      redactions: { email: 1, url: 0, phone: 1, idNumber: 0, name: 3 },
      error: null,
    });
    expect(row.snapshotAt).not.toBeNull();
    const result = analysisResultSchema.parse(row.resultJson);
    expect(result.summary).toBe('Distance and quality.');
    // Sorted by size; the theme with no real answers is gone.
    expect(result.themes.map((t) => [t.title, t.answerCount])).toEqual([['Dirty water', 2], ['Distance', 2]]);
    // Only quotes that really appear in the theme's answers survive.
    expect(result.themes[0]!.quotes).toEqual(['water is dirty.', 'Water is dirty after rain.']);
    expect(result.themes[1]!.quotes).toEqual(['The tap is far', 'The tap is 3 km away.']);
    const subs = await db.submission.findMany({ where: { formVersion: { formId } }, orderBy: { collectedAt: 'desc' } });
    expect(result.themes[0]!.submissionIds).toEqual([subs[1]!.id, subs[0]!.id]);
  });

  it('a finished analysis is left alone, without calling the model again', async () => {
    const formId = await formWith([{ problems: 'Too far' }]);
    const analysis = await newAnalysis(formId);
    const { model, received } = fakeModel(() => ({}));
    const job = themeAnalysisJob({ db, themeModel: model });
    await job.run({ analysisId: analysis.id }, context(1, 3));
    expect(await job.run({ analysisId: analysis.id }, context(1, 3))).toEqual({ skipped: 'SUCCEEDED' });
    expect(received).toHaveLength(1);
  });

  describe('failures', () => {
    it('an AI error that retrying cannot fix fails at once (no paid retries)', async () => {
      const analysis = await newAnalysis(await formWith([{ problems: 'Too far' }]));
      const { model } = fakeModel(() => new ThemeModelError('The AI model declined to analyse these answers.', false));
      const run = themeAnalysisJob({ db, themeModel: model }).run({ analysisId: analysis.id }, context(1, 3));
      await expect(run).rejects.toThrow(UnrecoverableError);
      expect(await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } })).toMatchObject({
        status: 'FAILED',
        error: 'The AI model declined to analyse these answers.',
      });
    });

    it('a temporary AI error waits for a retry; the last try gives up', async () => {
      const analysis = await newAnalysis(await formWith([{ problems: 'Too far' }]));
      const { model } = fakeModel(() => new ThemeModelError('The AI service is busy (rate limit); will retry.', true));
      const job = themeAnalysisJob({ db, themeModel: model });

      await expect(job.run({ analysisId: analysis.id }, context(1, 3))).rejects.toThrow('busy');
      let row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
      expect(row.status).toBe('QUEUED');
      expect(row.error).toMatch(/^Try 1 of 3 failed \(The AI service is busy/);

      await expect(job.run({ analysisId: analysis.id }, context(3, 3))).rejects.toThrow('busy');
      row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
      expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });
    });

    it('no answers, or a question that cannot be analysed, fail at once without calling the model', async () => {
      const { model, received } = fakeModel(() => ({}));
      const job = themeAnalysisJob({ db, themeModel: model });

      const empty = await newAnalysis(await formWith([{ problems: '   ' }, { problems: 42 }, { problems: undefined }]));
      await expect(job.run({ analysisId: empty.id }, context(1, 3))).rejects.toThrow('There are no answers to analyse.');

      const personal = await newAnalysis(await formWith([{ problems: 'x' }]), 'respondent');
      await expect(job.run({ analysisId: personal.id }, context(1, 3))).rejects.toThrow('(personal)');

      const notText = await newAnalysis(await formWith([{ problems: 'x' }]), 'size');
      await expect(job.run({ analysisId: notText.id }, context(1, 3))).rejects.toThrow('(not_text)');

      expect(received).toEqual([]);
      for (const id of [empty.id, personal.id, notText.id]) {
        expect((await db.analysis.findUniqueOrThrow({ where: { id } })).status).toBe('FAILED');
      }
    });

    it('onFailed marks an analysis stuck in progress as FAILED', async () => {
      const analysis = await newAnalysis(await formWith([{ problems: 'x' }]));
      await db.analysis.update({ where: { id: analysis.id }, data: { status: 'RUNNING' } });
      const { model } = fakeModel(() => ({}));
      await themeAnalysisJob({ db, themeModel: model }).onFailed!(
        { analysisId: analysis.id },
        new Error('job stalled more than allowable limit'),
        silentLogger,
      );
      expect((await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } })).status).toBe('FAILED');
    });
  });

  // -------------------------------------------------------------------------
  describe('choosing the answers to send', () => {
    it('takes the most recent non-empty text answers, within the limits', async () => {
      const formId = await formWith([
        { problems: 'oldest' },
        { problems: '' },
        { problems: 'middle' },
        { problems: ['not', 'text'] },
        { problems: 'newest' },
      ]);
      const all = await prepareAnalysisInput(db, formId, 'problems', []);
      expect(all.answersAvailable).toBe(3);
      expect(all.answers.map((a) => a.original)).toEqual(['newest', 'middle', 'oldest']);

      const fewer = await prepareAnalysisInput(db, formId, 'problems', [], { maxAnswers: 2, maxCharacters: 1_000 });
      expect(fewer.answers.map((a) => a.original)).toEqual(['newest', 'middle']);
      expect(fewer.answersAvailable).toBe(3);

      const shorter = await prepareAnalysisInput(db, formId, 'problems', [], { maxAnswers: 10, maxCharacters: 8 });
      expect(shorter.answers.map((a) => a.original)).toEqual(['newest']);
    });
  });

  it('checkedResult never invents: unknown numbers, missing quotes and empty themes are dropped', () => {
    const answers = [{ submissionId: randomUUID(), original: 'a', redacted: 'a' }];
    const result = checkedResult(
      { summary: 's', themes: [{ title: ' T ', description: ' D ', answers: [1, 1.5, -1, 2], quotes: ['a', 'b'] }] },
      answers,
      ['a'],
    );
    expect(result.themes).toEqual([
      { title: 'T', description: 'D', answerCount: 1, submissionIds: [answers[0]!.submissionId], participantIds: [], quotes: ['a'] },
    ]);
  });

  // -------------------------------------------------------------------------
  it('runs through a real queue and worker', async () => {
    const prefix = testPrefix();
    const connection = { url: redisUrl() };
    const redis: Redis = await connectRedis();
    const { model } = fakeModel(() => ({ themes: [{ title: 'Far', description: 'd', answers: [1], quotes: [] }] }));
    let running: RunningWorkers | undefined;
    const queue = new Queue(QUEUES.analysis, { connection, prefix });
    try {
      running = await startWorkers({
        connection,
        prefix,
        concurrency: 1,
        handlers: buildHandlers({ db, exportsDir: '.', retentionDays: 7, themeModel: model }),
        log: silentLogger,
      });
      const analysis = await newAnalysis(await formWith([{ problems: 'Too far' }]));
      await queue.add(THEME_ANALYSIS_JOB, { analysisId: analysis.id }, { jobId: analysis.id });
      const job = await settled(queue, analysis.id);
      expect(await job.getState()).toBe('completed');
      expect((await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } })).status).toBe('SUCCEEDED');
    } finally {
      await running?.close(true);
      await queue.close();
      await deleteKeys(redis, prefix);
      await redis.quit();
    }
  });
});
