import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Point the API at a Redis that isn't there. This must happen before the app's
// modules are loaded (they read the settings when imported), hence the
// dynamic import below.
// (Test files can share a process, so the real value is put back afterwards.)
const realRedisUrl = process.env.REDIS_URL;
process.env.REDIS_URL = 'redis://127.0.0.1:1';
const { createUserAndLogin, startApp } = await import('./helpers.js');

const definition: FormDefinition = {
  questions: [{ id: 'q', type: 'short_text', label: 'Q', required: true }],
};

let app: NestExpressApplication;
let admin: { token: string };
const api = () => request(app.getHttpServer());

beforeAll(async () => {
  app = await startApp();
  admin = await createUserAndLogin(app, 'ADMIN');
});

afterAll(async () => {
  await app?.close();
  process.env.REDIS_URL = realRedisUrl;
});

it('answers 503 at once when the job queue is down, and does not leave the form blocked', async () => {
  const auth = { Authorization: `Bearer ${admin.token}` };
  const form = await api().post('/forms').set(auth).send({ title: 'F' }).expect(201);
  await api().put(`/forms/${form.body.id}/versions/1`).set(auth).send({ schemaJson: definition }).expect(200);
  await api().post(`/forms/${form.body.id}/versions/1/publish`).set(auth).expect(200);

  const started = Date.now();
  const res = await api().post(`/forms/${form.body.id}/exports`).set(auth).expect(503);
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
  await api().post(`/forms/${form.body.id}/exports`).set(auth).expect(503);
});
