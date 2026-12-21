import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { analysisResultSchema, type FormDefinition } from '@fieldnotes/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ThemeModel, ThemeModelInput } from '../src/ai/theme-model.js';
import type { JobContext } from '../src/job-handler.js';
import { deleteFilesJob } from '../src/jobs/delete-files.js';
import { themeAnalysisJob } from '../src/jobs/theme-analysis.js';
import { silentLogger } from '../src/logger.js';

// Phase 11b in the worker: voided answers never reach the AI, an erase while
// an analysis runs leaves no quotes in its result, and the audio files of
// erased interviews are deleted (and tried again while they can't be).

const definition: FormDefinition = {
  questions: [{ id: 'problems', type: 'long_text', label: 'What problems do you face getting water?', required: false }],
};
const ai = { provider: 'openai', providerName: 'OpenAI', keyConfigured: true } as const;
const context: JobContext = { jobId: 'direct', attempt: 1, maxAttempts: 3, signal: new AbortController().signal, log: silentLogger };

describe('voiding and erasing, in the worker (real Postgres test database)', () => {
  let db: PrismaClient;
  let leadId: string;
  let dir: string;

  beforeAll(async () => {
    db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!));
    await db.platformSettings.update({ where: { id: 1 }, data: { aiEnabled: true } });
    leadId = (await db.user.create({ data: { email: `lead-${randomUUID()}@example.com`, passwordHash: 'x', name: 'Lead' } })).id;
    dir = await mkdtemp(join(tmpdir(), 'fieldnotes-erase-'));
  });

  afterAll(async () => {
    await db?.$disconnect();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function formWith(answers: string[]) {
    const project = await db.project.create({ data: { name: 'Test project', aiProvider: 'openai' } });
    const form = await db.form.create({ data: { title: 'Water survey', createdById: leadId, projectId: project.id } });
    const version = await db.formVersion.create({ data: { formId: form.id, version: 1, schemaJson: definition, publishedAt: new Date() } });
    const ids = answers.map(() => randomUUID());
    await db.submission.createMany({
      data: answers.map((problems, i) => ({
        id: ids[i]!,
        formVersionId: version.id,
        enumeratorId: leadId,
        answersJson: { problems },
        collectedAt: new Date(Date.parse('2026-03-01T08:00:00Z') + i * 60_000),
      })),
    });
    const analysis = await db.analysis.create({
      data: { projectId: project.id, target: `${form.id}:problems`, formId: form.id, questionId: 'problems', questionLabel: 'Q', requestedById: leadId },
    });
    return { ids, analysis };
  }

  function model(during?: () => Promise<void>) {
    const received: ThemeModelInput[] = [];
    const themeModel: ThemeModel = {
      async analyse(input) {
        received.push(input);
        await during?.();
        return {
          summary: 'S',
          model: 'test-model',
          inputTokens: 1,
          outputTokens: 1,
          themes: [{ title: 'Distance', description: 'Far taps.', answers: [1], quotes: ['The tap is far'] }],
        };
      },
    };
    return { themeModel, received };
  }

  it('a voided answer is never sent to the AI', async () => {
    const { ids, analysis } = await formWith(['The tap is far', 'Secret test answer']);
    await db.submission.update({ where: { id: ids[1]! }, data: { voidedAt: new Date(), voidedById: leadId, voidReason: 'Test data' } });
    const { themeModel, received } = model();
    await themeAnalysisJob({ db, themeModel, ai }).run({ analysisId: analysis.id }, context);
    expect(received[0]!.answers).toEqual(['The tap is far']);
    expect(JSON.stringify(received)).not.toContain('Secret test answer');
    const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', answersAvailable: 1 });
    expect(analysisResultSchema.parse(row.resultJson).themes[0]!.quotes).toEqual(['The tap is far']);
  });

  it('something erased while the analysis runs: the result keeps no quotes', async () => {
    const { analysis } = await formWith(['The tap is far']);
    // What the erase does to a running analysis (RemovalService, via markAnalysesOutdated).
    const { themeModel } = model(async () => {
      await db.analysis.update({ where: { id: analysis.id }, data: { quotesRemoved: true, outdatedAt: new Date() } });
    });
    await themeAnalysisJob({ db, themeModel, ai }).run({ analysisId: analysis.id }, context);
    const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    expect(row.status).toBe('SUCCEEDED');
    const result = analysisResultSchema.parse(row.resultJson);
    expect(result.themes.map((t) => t.title)).toEqual(['Distance']);
    expect(result.themes[0]!.quotes).toEqual([]);
  });

  it('an erase that started around the snapshot (not marked on the analysis) still leaves no quotes; a void marks it out of date', async () => {
    for (const action of ['ERASED', 'VOIDED'] as const) {
      const { ids, analysis } = await formWith(['The tap is far']);
      // Only the project's removal record says it: the erase had not reached this analysis.
      const { themeModel } = model(async () => {
        await db.removalRecord.create({ data: { projectId: analysis.projectId, action, kind: 'SURVEY', itemId: ids[0]!, actorId: leadId, ...(action === 'VOIDED' ? { reason: 'Test' } : {}) } });
      });
      await themeAnalysisJob({ db, themeModel, ai }).run({ analysisId: analysis.id }, context);
      const row = await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
      expect(row.outdatedAt, action).not.toBeNull();
      expect(row.quotesRemoved, action).toBe(action === 'ERASED');
      expect(analysisResultSchema.parse(row.resultJson).themes[0]!.quotes, action).toEqual(action === 'ERASED' ? [] : ['The tap is far']);
    }
  });

  it('a missing recordings folder (storage not mounted) deletes nothing and keeps the list', async () => {
    // Nothing to delete: fine without the folder (it appears with the first upload).
    expect(await deleteFilesJob({ db, recordingsDir: join(dir, 'not-yet') }).run({}, context)).toEqual({ deleted: 0 });
    const name = randomUUID();
    await db.fileToDelete.create({ data: { name } });
    await expect(deleteFilesJob({ db, recordingsDir: join(dir, 'not-mounted') }).run({}, context)).rejects.toThrow(/is not there/);
    expect(await db.fileToDelete.count({ where: { name } })).toBe(1);
    await db.fileToDelete.delete({ where: { name } });
  });

  it("deletes erased interviews' audio files; one it can't delete stays listed and the job fails (to be tried again)", async () => {
    const gone = randomUUID();
    const stuck = randomUUID();
    const keep = randomUUID();
    await writeFile(join(dir, gone), 'audio');
    await writeFile(join(dir, keep), 'audio of another interview');
    await mkdir(join(dir, stuck, 'inside'), { recursive: true }); // a folder: rm without "recursive" refuses it
    await db.fileToDelete.createMany({ data: [{ name: gone }, { name: stuck }] });

    const job = deleteFilesJob({ db, recordingsDir: dir });
    await expect(job.run({}, context)).rejects.toThrow(/could not be deleted yet/);
    expect((await readdir(dir)).sort()).toEqual([keep, stuck].sort());
    expect(await db.fileToDelete.findMany({ select: { name: true, attempts: true } })).toEqual([{ name: stuck, attempts: 1 }]);
    const row = await db.fileToDelete.findUniqueOrThrow({ where: { name: stuck } });
    expect(row.lastError).toBeTruthy();

    // Once it can be deleted, the next run finishes the job.
    await rm(join(dir, stuck), { recursive: true });
    await writeFile(join(dir, stuck), 'audio');
    expect(await job.run({}, context)).toEqual({ deleted: 1 });
    expect(await readdir(dir)).toEqual([keep]);
    expect(await db.fileToDelete.count()).toBe(0);
  });

  it('only plain recording ids can be listed for deletion (no paths)', async () => {
    for (const name of ['../secret', '/etc/passwd', `${randomUUID()}/../x`, 'a.m4a']) {
      await expect(db.fileToDelete.create({ data: { name } })).rejects.toThrow();
    }
  });
});
