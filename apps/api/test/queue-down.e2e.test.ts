import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { TestAccount } from './helpers.js';

/** This file's project: every project route starts with it. */
let base = '';

// Point the API at a Redis that isn't there. This must happen before the app's
// modules are loaded (they read the settings when imported), hence the
// dynamic import below.
// (Test files can share a process, so the real value is put back afterwards.)
const realRedisUrl = process.env.REDIS_URL;
process.env.REDIS_URL = 'redis://127.0.0.1:1';
const { createUserAndLogin, startApp, turnOnAi } = await import('./helpers.js');

const definition: FormDefinition = {
  questions: [{ id: 'q', type: 'short_text', label: 'Q', required: true }],
};

let app: NestExpressApplication;
let admin: TestAccount;
const api = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await startApp();
  admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
});

afterAll(async () => {
  await app?.close();
  process.env.REDIS_URL = realRedisUrl;
});

it('answers 503 at once when the job queue is down, and does not leave the form blocked', async () => {
  const auth = { Authorization: `Bearer ${admin.token}` };
  const form = await api().post(`${base}/forms`).set(auth).send({ title: 'F' }).expect(201);
  await api().put(`${base}/forms/${form.body.id}/versions/1`).set(auth).send({ schemaJson: definition }).expect(200);
  await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(auth).expect(200);

  const started = Date.now();
  const res = await api().post(`${base}/forms/${form.body.id}/exports`).set(auth).expect(503);
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(res.body.message).toBe(
    'The export could not be started because the job queue is unavailable. Please try again later.',
  );

  // The export is recorded as FAILED (not stuck "in progress"), so the next
  // request tries again instead of returning the dead one.
  const rows = await app.get(PrismaService).export.findMany({ where: { formId: form.body.id } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    status: 'FAILED',
    error: 'Could not queue the export: the job queue is unavailable.',
  });
  await api().post(`${base}/forms/${form.body.id}/exports`).set(auth).expect(503);
});

it('an AI analysis also answers 503 at once and is recorded as FAILED', async () => {
  const auth = { Authorization: `Bearer ${admin.token}` };
  const withText: FormDefinition = {
    questions: [{ id: 'problems', type: 'long_text', label: 'Problems', required: false }],
  };
  const form = await api().post(`${base}/forms`).set(auth).send({ title: 'G' }).expect(201);
  await api().put(`${base}/forms/${form.body.id}/versions/1`).set(auth).send({ schemaJson: withText }).expect(200);
  const version = await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(auth).expect(200);
  const prisma = app.get(PrismaService);
  const enumerator = await prisma.user.findFirstOrThrow();
  await prisma.submission.create({
    data: {
      id: crypto.randomUUID(),
      formVersionId: version.body.id,
      enumeratorId: enumerator.id,
      answersJson: { problems: 'Too far' },
      collectedAt: new Date(),
    },
  });

  await turnOnAi(app, admin.projectId);
  const started = Date.now();
  const res = await api().post(`${base}/forms/${form.body.id}/analyses`).set(auth).send({ questionId: 'problems' }).expect(503);
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(res.body.message).toMatch(/job queue is unavailable/);
  const rows = await prisma.analysis.findMany({ where: { formId: form.body.id } });
  expect(rows.map((r) => r.status)).toEqual(['FAILED']);
  // Nothing was sent or paid, so it doesn't use up the project's daily limit (Phase 10).
  expect((await api().get(`${base}/ai`).set(auth).expect(200)).body.usedToday).toBe(0);
});
