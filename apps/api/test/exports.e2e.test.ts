import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  CSV_EXPORT_JOB,
  exportViewSchema,
  QUEUES,
  type ExportView,
  type FormDefinition,
} from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createUserAndLogin, startApp, type TestAccount } from './helpers.js';

/** This file's project: every project route starts with it. */
let base = '';

const definition: FormDefinition = {
  questions: [{ id: 'respondent', type: 'short_text', label: 'Respondent name', required: true }],
};
const DAY_MS = 24 * 60 * 60 * 1000;

describe('exports (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let queue: Queue;
  let admin: TestAccount;
  let enumerator: TestAccount;

  const api = () => request(app.getHttpServer());
  const as = (user: { token: string }) => ({ Authorization: `Bearer ${user.token}` });
  const view = (body: unknown): ExportView => exportViewSchema.parse(body);

  /** A new form with one published version (and so, exportable). */
  async function publishedForm(title = 'Household survey'): Promise<string> {
    const form = await api().post(`${base}/forms`).set(as(admin)).send({ title }).expect(201);
    await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(admin)).send({ schemaJson: definition }).expect(200);
    await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(admin)).expect(200);
    return form.body.id;
  }

  /** Does what the worker does when it finishes (the worker has its own tests). */
  async function finish(id: string, content: string, expiresAt = new Date(Date.now() + 7 * DAY_MS)) {
    await writeFile(join(process.env.EXPORTS_DIR!, `${id}.csv`), content);
    await prisma.export.update({
      where: { id },
      data: {
        status: 'SUCCEEDED',
        startedAt: new Date(),
        finishedAt: new Date(),
        snapshotAt: new Date(),
        attempts: 1,
        rowCount: 1,
        byteSize: Buffer.byteLength(content),
        expiresAt,
      },
    });
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
    enumerator = await createUserAndLogin(app, 'ENUMERATOR');
    // The same queue the API adds to (this test file's own key prefix).
    queue = new Queue(QUEUES.exports, {
      connection: { url: process.env.REDIS_URL! },
      prefix: process.env.QUEUE_PREFIX,
    });
  });

  afterAll(async () => {
    await queue?.close();
    await app?.close();
  });

  // -------------------------------------------------------------------------
  it('every export route is ADMIN only', async () => {
    const formId = await publishedForm();
    const id = randomUUID();
    const routes: [string, string][] = [
      ['post', `${base}/forms/${formId}/exports`],
      ['get', `${base}/exports`],
      ['get', `${base}/exports/${id}`],
      ['get', `${base}/exports/${id}/download`],
    ];
    for (const [method, path] of routes) {
      await api()[method as 'get'](path).expect(401);
      await api()[method as 'get'](path).set(as(enumerator)).expect(403);
    }
  });

  describe('POST /forms/:formId/exports', () => {
    it('creates a QUEUED export and queues its job (202)', async () => {
      const formId = await publishedForm('Water points: 2026 / Q1');
      const res = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202);
      const created = view(res.body);
      expect(created).toMatchObject({
        formId,
        formTitle: 'Water points: 2026 / Q1',
        status: 'QUEUED',
        requestedBy: { id: admin.id, name: 'Test ADMIN' },
        attempts: 0,
        fileName: 'water-points-2026-q1-submissions.csv',
        startedAt: null,
        rowCount: null,
        error: null,
      });

      const job = await queue.getJob(created.id);
      expect(job?.name).toBe(CSV_EXPORT_JOB);
      expect(job?.data).toEqual({ exportId: created.id });
      expect(job?.opts.attempts).toBe(3);
    });

    it('asking again while one is in progress returns that one (200), not a second export', async () => {
      const formId = await publishedForm();
      const first = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202);
      const again = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(200);
      expect(again.body.id).toBe(first.body.id);

      await prisma.export.update({ where: { id: first.body.id }, data: { status: 'RUNNING' } });
      const whileRunning = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(200);
      expect(whileRunning.body.id).toBe(first.body.id);
      expect(await prisma.export.count({ where: { formId } })).toBe(1);
    });

    it('requests arriving at the same moment still make only one export', async () => {
      const formId = await publishedForm();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => api().post(`${base}/forms/${formId}/exports`).set(as(admin))),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 202]);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(await prisma.export.count({ where: { formId } })).toBe(1);
    });

    it('a finished export does not block a new one', async () => {
      const formId = await publishedForm();
      const first = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202);
      await finish(first.body.id, 'x');
      const second = await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202);
      expect(second.body.id).not.toBe(first.body.id);
    });

    it('404 for an unknown form, 409 for a form with no published version', async () => {
      await api().post(`${base}/forms/${randomUUID()}/exports`).set(as(admin)).expect(404);
      const draftOnly = await api().post(`${base}/forms`).set(as(admin)).send({ title: 'Draft only' }).expect(201);
      const res = await api().post(`${base}/forms/${draftOnly.body.id}/exports`).set(as(admin)).expect(409);
      expect(res.body.message).toBe('This form has no published version yet, so it has no submissions.');
      await api().post(`${base}/forms/not-a-uuid/exports`).set(as(admin)).expect(400);
    });
  });

  describe('GET /exports and GET /exports/:id', () => {
    it('lists exports newest first, optionally for one form', async () => {
      const formA = await publishedForm('Form A');
      const formB = await publishedForm('Form B');
      const a = (await api().post(`${base}/forms/${formA}/exports`).set(as(admin)).expect(202)).body;
      const b = (await api().post(`${base}/forms/${formB}/exports`).set(as(admin)).expect(202)).body;

      const all = await api().get(`${base}/exports`).set(as(admin)).expect(200);
      const ids = all.body.map((e: ExportView) => e.id);
      expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
      all.body.forEach(view);

      const onlyA = await api().get(`${base}/exports?formId=${formA}`).set(as(admin)).expect(200);
      expect(onlyA.body.map((e: ExportView) => e.id)).toEqual([a.id]);
      await api().get(`${base}/exports?limit=0`).set(as(admin)).expect(400);
      await api().get(`${base}/exports?formId=x`).set(as(admin)).expect(400);
    });

    it('shows one export; 404 if unknown', async () => {
      const formId = await publishedForm();
      const created = (await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202)).body;
      const res = await api().get(`${base}/exports/${created.id.toUpperCase()}`).set(as(admin)).expect(200);
      expect(view(res.body)).toEqual(created);
      await api().get(`${base}/exports/${randomUUID()}`).set(as(admin)).expect(404);
    });
  });

  describe('GET /exports/:id/download', () => {
    it('streams the finished file, with headers that keep it out of caches', async () => {
      const formId = await publishedForm('Household survey');
      const created = (await api().post(`${base}/forms/${formId}/exports`).set(as(admin)).expect(202)).body;
      const content = '﻿"submission_id"\r\n"abc"\r\n';
      await finish(created.id, content);

      const res = await api().get(`${base}/exports/${created.id}/download`).set(as(admin)).buffer(true).expect(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toBe('attachment; filename="household-survey-submissions.csv"');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(Number(res.headers['content-length'])).toBe(Buffer.byteLength(content));
      expect(res.text).toBe(content);
    });

    it('409 while not ready or failed; 410 once expired or missing', async () => {
      const notReady = (await api().post(`${base}/forms/${await publishedForm()}/exports`).set(as(admin)).expect(202)).body;
      const queued = await api().get(`${base}/exports/${notReady.id}/download`).set(as(admin)).expect(409);
      expect(queued.body.message).toBe('This export is not ready yet (status QUEUED). Try again shortly.');

      const failed = (await api().post(`${base}/forms/${await publishedForm()}/exports`).set(as(admin)).expect(202)).body;
      await prisma.export.update({
        where: { id: failed.id },
        data: { status: 'FAILED', finishedAt: new Date(), error: 'disk full' },
      });
      const failedRes = await api().get(`${base}/exports/${failed.id}/download`).set(as(admin)).expect(409);
      expect(failedRes.body.message).toBe('This export failed: disk full. Request a new one.');

      const expired = (await api().post(`${base}/forms/${await publishedForm()}/exports`).set(as(admin)).expect(202)).body;
      await finish(expired.id, 'x');
      await prisma.export.update({ where: { id: expired.id }, data: { status: 'EXPIRED' } });
      await api().get(`${base}/exports/${expired.id}/download`).set(as(admin)).expect(410);

      // Past its expiry but not yet cleaned up by the hourly job: already refused.
      const late = (await api().post(`${base}/forms/${await publishedForm()}/exports`).set(as(admin)).expect(202)).body;
      await finish(late.id, 'x', new Date(Date.now() - 1_000));
      await api().get(`${base}/exports/${late.id}/download`).set(as(admin)).expect(410);

      // Finished, but the file is gone (e.g. deleted by hand).
      const missing = (await api().post(`${base}/forms/${await publishedForm()}/exports`).set(as(admin)).expect(202)).body;
      await prisma.export.update({
        where: { id: missing.id },
        data: {
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          snapshotAt: new Date(),
          rowCount: 0,
          byteSize: 0,
          expiresAt: new Date(Date.now() + DAY_MS),
        },
      });
      const gone = await api().get(`${base}/exports/${missing.id}/download`).set(as(admin)).expect(410);
      expect(gone.body.message).toBe('The file for this export is missing. Request a new one.');
    });
  });
});
