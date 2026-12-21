import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { CSV_EXPORT_JOB, QUEUES, type FormDefinition } from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ThemeModel } from '../src/ai/theme-model.js';
import type { JobContext } from '../src/job-handler.js';
import { csvExportJob } from '../src/jobs/csv-export.js';
import { expireExportsJob } from '../src/jobs/expire-exports.js';
import { buildHandlers } from '../src/jobs/index.js';
import { silentLogger } from '../src/logger.js';
import { scheduleRecurringJobs } from '../src/schedules.js';
import { startWorkers, type RunningWorkers } from '../src/worker.js';
import { connectRedis, deleteKeys, redisUrl, settled, testPrefix } from './redis.js';

const definition: FormDefinition = {
  questions: [
    { id: 'respondent', type: 'short_text', label: 'Respondent name', required: true },
    { id: 'size', type: 'number', label: 'Household size', required: true },
    {
      id: 'water',
      type: 'single_choice',
      label: 'Water source',
      required: true,
      choices: [
        { id: 'piped', label: 'Piped' },
        { id: 'well', label: 'Well' },
      ],
    },
  ],
};

const DAY_MS = 24 * 60 * 60 * 1000;
const unusedThemeModel: ThemeModel = {
  analyse: () => Promise.reject(new Error('not used in export tests')),
};
const prefix = testPrefix();
const connection = { url: redisUrl() };

describe('export jobs (real Postgres test database + Redis)', () => {
  let db: PrismaClient;
  let redis: Redis;
  let exportsDir: string;
  let adminId: string;
  let enumeratorId: string;
  const running: RunningWorkers[] = [];
  const queues: Queue[] = [];

  /** A handler context for calling a job directly, without Redis. */
  const context = (attempt: number, maxAttempts: number, signal = new AbortController().signal): JobContext => ({
    jobId: 'direct',
    attempt,
    maxAttempts,
    signal,
    log: silentLogger,
  });

  /** A form with a published version and `rows` submissions. Each test gets its own. */
  async function formWithSubmissions(rows: number) {
    const form = await db.form.create({ data: { title: 'Household survey', createdById: adminId, projectId: (await db.project.create({ data: { name: 'Test project' } })).id } });
    const version = await db.formVersion.create({
      data: { formId: form.id, version: 1, schemaJson: definition, publishedAt: new Date() },
    });
    const start = Date.parse('2026-01-01T08:00:00Z');
    await db.submission.createMany({
      data: Array.from({ length: rows }, (_, i) => ({
        id: randomUUID(),
        formVersionId: version.id,
        enumeratorId,
        answersJson: { respondent: `Person ${i + 1}`, size: i % 7, water: i % 2 ? 'well' : 'piped' },
        collectedAt: new Date(start + i * 60_000),
      })),
    });
    return form.id;
  }

  async function newExport(formId: string) {
    return db.export.create({
      data: { formId, requestedById: adminId, fileName: 'household-survey-submissions.csv' },
    });
  }

  beforeAll(async () => {
    db = new PrismaClient(prismaClientOptions(process.env.DATABASE_URL!));
    redis = await connectRedis();
    exportsDir = await mkdtemp(join(tmpdir(), 'fieldnotes-exports-'));
    const admin = await db.user.create({
      data: { email: 'admin@example.com', passwordHash: 'x', name: 'Ada Admin' },
    });
    const enumerator = await db.user.create({
      data: { email: 'enum@example.com', passwordHash: 'x', name: 'Eno Enumerator' },
    });
    adminId = admin.id;
    enumeratorId = enumerator.id;
  });

  afterAll(async () => {
    await Promise.all(running.map((r) => r.close(true)));
    await Promise.all(queues.map((q) => q.close()));
    if (redis) {
      await deleteKeys(redis, prefix);
      await redis.quit();
    }
    await db?.$disconnect();
    if (exportsDir) await rm(exportsDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('through a real worker and queue', () => {
    let exportsQueue: Queue;

    beforeAll(async () => {
      running.push(
        await startWorkers({
          connection,
          prefix,
          concurrency: 2,
          handlers: buildHandlers({ db, exportsDir, retentionDays: 7, themeModel: unusedThemeModel, ai: { provider: 'openai', providerName: 'OpenAI', keyConfigured: false } }),
          log: silentLogger,
        }),
      );
      exportsQueue = new Queue(QUEUES.exports, { connection, prefix });
      queues.push(exportsQueue);
    });

    it('builds the CSV and records the result', async () => {
      const formId = await formWithSubmissions(3);
      const created = await newExport(formId);
      await exportsQueue.add(CSV_EXPORT_JOB, { exportId: created.id }, { jobId: created.id });
      const job = await settled(exportsQueue, created.id);
      expect(await job.getState()).toBe('completed');

      const done = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(done).toMatchObject({ status: 'SUCCEEDED', attempts: 1, rowCount: 3, error: null });
      const path = join(exportsDir, `${created.id}.csv`);
      const text = await readFile(path, 'utf8');
      expect(done.byteSize).toBe((await stat(path)).size);
      expect(done.snapshotAt!.getTime()).toBeGreaterThanOrEqual(done.startedAt!.getTime() - 1_000);
      expect(done.expiresAt!.getTime() - done.finishedAt!.getTime()).toBe(7 * DAY_MS);

      const lines = text.split('\r\n');
      expect(lines[0]).toBe(
        '﻿"submission_id","version","enumerator","collected_at","received_at","Respondent name","Household size","Water source"',
      );
      expect(lines[1]).toMatch(/^"[0-9a-f-]{36}","1","Eno Enumerator","2026-01-01T08:00:00.000Z","[^"]+","Person 1","0","Piped"$/);
      expect(lines[2]).toMatch(/"Person 2","1","Well"$/);
      expect(lines).toHaveLength(5); // header, 3 rows, and the empty string after the last CRLF
      // No temporary files left behind.
      expect((await readdir(exportsDir)).filter((n) => n.endsWith('.part'))).toEqual([]);
    });

    it('reads every row of a large form, across several batches', async () => {
      const formId = await formWithSubmissions(1_050);
      const created = await newExport(formId);
      await exportsQueue.add(CSV_EXPORT_JOB, { exportId: created.id }, { jobId: created.id });
      await settled(exportsQueue, created.id);

      const done = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(done.rowCount).toBe(1_050);
      const text = await readFile(join(exportsDir, `${created.id}.csv`), 'utf8');
      const ids = text.split('\r\n').slice(1, -1).map((line) => line.slice(1, 37));
      expect(new Set(ids).size).toBe(1_050); // none repeated, none missing
    });

    it('adding the same export twice queues it once (job id = export id)', async () => {
      const formId = await formWithSubmissions(1);
      const created = await newExport(formId);
      await exportsQueue.add(CSV_EXPORT_JOB, { exportId: created.id }, { jobId: created.id });
      await exportsQueue.add(CSV_EXPORT_JOB, { exportId: created.id }, { jobId: created.id });
      await settled(exportsQueue, created.id);
      expect((await db.export.findUniqueOrThrow({ where: { id: created.id } })).attempts).toBe(1);
      expect(await exportsQueue.getJobCountByTypes('completed')).toBeGreaterThan(0);
    });

    it('an export that does not exist fails at once, without retrying', async () => {
      const id = randomUUID();
      await exportsQueue.add(CSV_EXPORT_JOB, { exportId: id }, { jobId: id, attempts: 3 });
      const job = await settled(exportsQueue, id);
      expect(job.attemptsMade).toBe(1);
      expect(job.failedReason).toBe(`Export ${id} does not exist`);
    });
  });

  // -------------------------------------------------------------------------
  describe('retries, failures and repeats (calling the job directly)', () => {
    it('a finished export is left alone when the job runs again', async () => {
      const handler = csvExportJob({ db, exportsDir, retentionDays: 7 });
      const created = await newExport(await formWithSubmissions(2));
      await handler.run({ exportId: created.id }, context(1, 3));
      const path = join(exportsDir, `${created.id}.csv`);
      const before = await stat(path);

      expect(await handler.run({ exportId: created.id }, context(1, 3))).toEqual({ skipped: 'SUCCEEDED' });
      expect((await stat(path)).mtimeMs).toBe(before.mtimeMs);
    });

    it('a failed try goes back to QUEUED with the reason; the last one marks it FAILED', async () => {
      // A file where the folder should be: every try fails to create it.
      const blocked = join(exportsDir, 'not-a-folder');
      await writeFile(blocked, 'x');
      const handler = csvExportJob({ db, exportsDir: blocked, retentionDays: 7 });
      const created = await newExport(await formWithSubmissions(1));

      await expect(handler.run({ exportId: created.id }, context(1, 2))).rejects.toThrow();
      let row = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.status).toBe('QUEUED');
      expect(row.error).toMatch(/^Try 1 of 2 failed \(.+\); retrying\.$/);

      await expect(handler.run({ exportId: created.id }, context(2, 2))).rejects.toThrow();
      row = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(row).toMatchObject({ status: 'FAILED', attempts: 2 });
      expect(row.finishedAt).not.toBeNull();
      expect(row.error).not.toMatch(/^Try/);
    });

    it('reads one snapshot: a submission arriving mid-export is not in the file', async () => {
      const formId = await formWithSubmissions(600); // two batches of 500
      const versionId = (await db.formVersion.findFirstOrThrow({ where: { formId } })).id;
      let inserted = false;
      // The database as the job sees it, except that right after the first
      // batch is read, another connection adds a submission that sorts last.
      const meddling = new Proxy(db, {
        get(target, prop) {
          if (prop !== '$transaction') return Reflect.get(target, prop);
          return (work: (tx: unknown) => Promise<unknown>, options: object) =>
            target.$transaction(
              (tx) =>
                work(
                  new Proxy(tx, {
                    get(innerTarget, innerProp) {
                      if (innerProp !== 'submission') return Reflect.get(innerTarget, innerProp);
                      return {
                        findMany: async (args: Parameters<typeof innerTarget.submission.findMany>[0]) => {
                          const rows = await innerTarget.submission.findMany(args);
                          if (!inserted) {
                            inserted = true;
                            await db.submission.create({
                              data: {
                                id: randomUUID(),
                                formVersionId: versionId,
                                enumeratorId,
                                answersJson: { respondent: 'Late arrival', size: 1, water: 'well' },
                                collectedAt: new Date('2030-01-01T00:00:00Z'),
                              },
                            });
                          }
                          return rows;
                        },
                      };
                    },
                  }),
                ),
              options,
            );
        },
      }) as PrismaClient;

      const created = await newExport(formId);
      await csvExportJob({ db: meddling, exportsDir, retentionDays: 7 }).run({ exportId: created.id }, context(1, 3));

      expect(inserted).toBe(true);
      const done = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(done.rowCount).toBe(600);
      const text = await readFile(join(exportsDir, `${created.id}.csv`), 'utf8');
      expect(text).not.toContain('Late arrival');
      // The late submission exists; it just arrived after the snapshot.
      expect(await db.submission.count({ where: { formVersionId: versionId } })).toBe(601);
    });

    it('a cancelled export removes its partial file and waits for its retry', async () => {
      const handler = csvExportJob({ db, exportsDir, retentionDays: 7 });
      const created = await newExport(await formWithSubmissions(5));
      const cancel = new AbortController();
      cancel.abort(new Error('worker shutting down'));

      await expect(handler.run({ exportId: created.id }, context(1, 3, cancel.signal))).rejects.toThrow();
      const row = await db.export.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.status).toBe('QUEUED');
      expect((await readdir(exportsDir)).filter((n) => n.startsWith(created.id))).toEqual([]);
    });

    it('onFailed marks an export that is stuck in progress as FAILED', async () => {
      const handler = csvExportJob({ db, exportsDir, retentionDays: 7 });
      const created = await newExport(await formWithSubmissions(1));
      await db.export.update({ where: { id: created.id }, data: { status: 'RUNNING' } });

      await handler.onFailed!({ exportId: created.id }, new Error('job stalled more than allowable limit'), silentLogger);
      expect(await db.export.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
        status: 'FAILED',
        error: 'job stalled more than allowable limit',
      });
    });
  });

  // -------------------------------------------------------------------------
  describe('expiry (the hourly housekeeping job)', () => {
    it('deletes expired files, fails abandoned exports and clears old partial files', async () => {
      const handler = expireExportsJob({ db, exportsDir });
      const build = csvExportJob({ db, exportsDir, retentionDays: 7 });

      const old = await newExport(await formWithSubmissions(1));
      await build.run({ exportId: old.id }, context(1, 3));
      await db.export.update({ where: { id: old.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });

      const fresh = await newExport(await formWithSubmissions(1));
      await build.run({ exportId: fresh.id }, context(1, 3));

      const abandoned = await newExport(await formWithSubmissions(1));
      await db.export.update({ where: { id: abandoned.id }, data: { createdAt: new Date(Date.now() - 2 * DAY_MS) } });
      const waiting = await newExport(await formWithSubmissions(1));

      const stalePart = join(exportsDir, `${randomUUID()}.csv.abcd1234.part`);
      const newPart = join(exportsDir, `${randomUUID()}.csv.efgh5678.part`);
      await writeFile(stalePart, 'half');
      await writeFile(newPart, 'half');
      const twoDaysAgo = new Date(Date.now() - 2 * DAY_MS);
      await utimes(stalePart, twoDaysAgo, twoDaysAgo);

      // Email changes (Phase 10): expired and long finished ones go, the others stay.
      const person = await db.user.create({ data: { email: `${randomUUID()}@example.com`, name: 'P', passwordHash: 'x' } });
      const change = (over: { usedAt?: Date; expiresAt?: Date }) =>
        db.emailChange.create({
          data: { userId: person.id, oldEmail: 'a@example.com', newEmail: 'b@example.com', sessionId: randomUUID(), expiresAt: new Date(Date.now() + DAY_MS), ...over },
        });
      await db.emailChange.deleteMany({}); // left by other test files, which share this database
      await change({ expiresAt: new Date(Date.now() - 1_000) });
      await change({ usedAt: new Date(Date.now() - 31 * DAY_MS) });
      const kept = [await change({}), await change({ usedAt: twoDaysAgo, expiresAt: twoDaysAgo })].map((c) => c.id);

      const result = await handler.run({}, context(1, 1));
      expect(result).toEqual({ expired: 1, abandoned: 1, partialFilesRemoved: 1, emailChangesRemoved: 2, undoEmailsSent: 0 });
      expect((await db.emailChange.findMany({ where: { userId: person.id } })).map((c) => c.id).sort()).toEqual(kept.sort());

      const status = async (id: string) => (await db.export.findUniqueOrThrow({ where: { id } })).status;
      expect(await status(old.id)).toBe('EXPIRED');
      expect(await status(fresh.id)).toBe('SUCCEEDED');
      expect(await status(abandoned.id)).toBe('FAILED');
      expect(await status(waiting.id)).toBe('QUEUED');
      const files = await readdir(exportsDir);
      expect(files).not.toContain(`${old.id}.csv`);
      expect(files).toContain(`${fresh.id}.csv`);
      expect(files).not.toContain(stalePart.split(/[\\/]/).pop());
      expect(files).toContain(newPart.split(/[\\/]/).pop());
    });

    it('is scheduled hourly, once, however often workers start', async () => {
      await scheduleRecurringJobs(connection, prefix);
      await scheduleRecurringJobs(connection, prefix);
      const system = new Queue(QUEUES.system, { connection, prefix });
      queues.push(system);
      const schedulers = await system.getJobSchedulers();
      // Expiring exports, and (Phase 11b) deleting the audio of erased interviews.
      expect(schedulers.map((s) => [s.key, s.every]).sort()).toEqual([
        ['delete-files-hourly', 3_600_000],
        ['expire-exports-hourly', 3_600_000],
      ]);
    });
  });
});
