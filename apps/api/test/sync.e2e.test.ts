import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  MAX_SYNC_BATCH,
  syncFormsResponseSchema,
  type FormDefinition,
  type SyncSubmissionsResponse,
} from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createUserAndLogin, startApp, type TestAccount } from './helpers.js';
import { adminQuery, databaseName } from '@fieldnotes/db/testing';

/** This file's project: every project route starts with it. */
let base = '';

const definition: FormDefinition = {
  questions: [
    { id: 'household_size', type: 'number', label: 'People in household', required: true, min: 1 },
    {
      id: 'water_source',
      type: 'single_choice',
      label: 'Main water source',
      required: true,
      choices: [
        { id: 'piped', label: 'Piped' },
        { id: 'well', label: 'Well' },
      ],
    },
  ],
};
const goodAnswers = { household_size: 4, water_source: 'well' };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('sync API (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: TestAccount;
  let enumerator: TestAccount;
  let otherEnumerator: TestAccount;
  let publishedFormId: string;
  let publishedVersionId: string;
  let secondPublishedVersionId: string;
  let draftVersionId: string;

  const api = () => request(app.getHttpServer());
  const bearer = (user: { token: string }) => ({ Authorization: `Bearer ${user.token}` });

  /** Creates a form as the admin; optionally fills and publishes version 1. Returns version 1's id. */
  async function makeForm(publish: boolean): Promise<{ formId: string; versionId: string }> {
    const form = await api().post(`${base}/forms`).set(bearer(admin)).send({ title: 'Household survey' }).expect(201);
    const formId = form.body.id as string;
    await api().put(`${base}/forms/${formId}/versions/1`).set(bearer(admin)).send({ schemaJson: definition }).expect(200);
    if (publish) {
      await api().post(`${base}/forms/${formId}/versions/1/publish`).set(bearer(admin)).expect(200);
    }
    return { formId, versionId: form.body.versions[0].id as string };
  }

  /** A valid submission for the published version, with a fresh client id. */
  function submission(overrides: Record<string, unknown> = {}) {
    return {
      id: randomUUID(),
      formVersionId: publishedVersionId,
      answers: goodAnswers,
      collectedAt: '2026-11-10T09:30:00.000Z',
      ...overrides,
    };
  }

  async function upload(
    user: { token: string },
    submissions: unknown[],
  ): Promise<SyncSubmissionsResponse> {
    const res = await api().post('/sync/submissions').set(bearer(user)).send({ submissions }).expect(200);
    return res.body as SyncSubmissionsResponse;
  }

  beforeAll(async () => {
    // Give this file's database a non-UTC default time zone, as a server
    // configured for local time would have. The API pins its sessions to UTC;
    // without that, every timestamp in these tests would be off by two hours.
    const url = new URL(process.env.DATABASE_URL!);
    await adminQuery(url, `ALTER DATABASE "${databaseName(url)}" SET timezone TO 'Africa/Johannesburg'`);

    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
    enumerator = await createUserAndLogin(app, 'ENUMERATOR');
    otherEnumerator = await createUserAndLogin(app, 'ENUMERATOR', 'other@example.com');
    ({ formId: publishedFormId, versionId: publishedVersionId } = await makeForm(true));
    secondPublishedVersionId = (await makeForm(true)).versionId;
    draftVersionId = (await makeForm(false)).versionId;
  });

  afterAll(async () => {
    await app?.close();
  });

  // -------------------------------------------------------------------------
  describe('access control', () => {
    it('both routes need a token (401)', async () => {
      await api().get('/sync/forms').expect(401);
      await api().post('/sync/submissions').send({ submissions: [submission()] }).expect(401);
    });

    it('both ENUMERATOR and ADMIN may use both routes', async () => {
      await api().get('/sync/forms').set(bearer(enumerator)).expect(200);
      await api().get('/sync/forms').set(bearer(admin)).expect(200);

      const item = submission();
      const body = await upload(admin, [item]);
      expect(body.results).toEqual([{ index: 0, id: item.id, status: 'created' }]);
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.enumeratorId).toBe(admin.id);
    });

    it('sessions run in UTC even though the database default is not', async () => {
      const [{ zone }] = await prisma.$queryRaw<{ zone: string }[]>`
        SELECT current_setting('TimeZone') AS zone`;
      expect(zone).toBe('UTC');
    });
  });

  // -------------------------------------------------------------------------
  describe('GET /sync/forms', () => {
    it('returns published versions with everything the phone needs, and a serverTime', async () => {
      const res = await api().get('/sync/forms').set(bearer(enumerator)).expect(200);
      const body = syncFormsResponseSchema.parse(res.body);

      const stored = await prisma.formVersion.findUniqueOrThrow({ where: { id: publishedVersionId } });
      expect(res.body.versions.find((v: { id: string }) => v.id === publishedVersionId)).toEqual({
        id: publishedVersionId,
        formId: publishedFormId,
        projectId: enumerator.projectId,
        kind: 'SURVEY',
        title: 'Household survey',
        version: 1,
        schemaJson: definition,
        publishedAt: stored.publishedAt!.toISOString(),
      });
      expect(body.versions.some((v) => v.id === draftVersionId)).toBe(false);
      // The projects the phone should show, with the user's role in each.
      expect(body.projects).toEqual([
        { id: enumerator.projectId, name: 'Shared test project', role: 'COLLECTOR', participantPrefix: null, lastParticipantNumber: 0 },
      ]);
      // Real time, not shifted by a time zone.
      expect(Math.abs(Date.parse(body.serverTime) - Date.now())).toBeLessThan(60_000);
    });

    it('with since, leaves out versions published well before it', async () => {
      // A member for a while (joined three hours ago)...
      await prisma.projectMember.update({
        where: { projectId_userId: { projectId: enumerator.projectId, userId: enumerator.id } },
        data: { createdAt: new Date(Date.now() - 3 * 3600_000) },
      });
      // ...and a version published two hours ago (set directly; the API always uses "now").
      const { formId } = await makeForm(false);
      const old = await prisma.formVersion.update({
        where: { formId_version: { formId, version: 1 } },
        data: { publishedAt: new Date(Date.now() - 2 * 3600_000) },
      });

      const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
      const res = await api().get(`/sync/forms?since=${oneHourAgo}`).set(bearer(enumerator)).expect(200);
      const ids = syncFormsResponseSchema.parse(res.body).versions.map((v) => v.id);
      expect(ids).toContain(publishedVersionId);
      expect(ids).not.toContain(old.id);

      const all = await api().get('/sync/forms').set(bearer(enumerator)).expect(200);
      expect(all.body.versions.map((v: { id: string }) => v.id)).toContain(old.id);

      // Someone who joined the project after their last sync gets it in full,
      // old versions included (they were never sent to that phone).
      await prisma.projectMember.update({
        where: { projectId_userId: { projectId: enumerator.projectId, userId: enumerator.id } },
        data: { createdAt: new Date() },
      });
      const joined = await api().get(`/sync/forms?since=${oneHourAgo}`).set(bearer(enumerator)).expect(200);
      expect(joined.body.versions.map((v: { id: string }) => v.id)).toContain(old.id);
    });

    it('does not lose a version whose publish commits just after a sync (commit lag)', async () => {
      const { versionId } = await makeForm(false);

      // Publish it inside a transaction we keep open for a moment: it gets its
      // publishedAt now, but other connections cannot see it until it commits.
      let commit!: () => void;
      const committed = new Promise<void>((resolve) => (commit = resolve));
      const publishing = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          UPDATE "FormVersion" SET "publishedAt" = clock_timestamp() WHERE "id" = ${versionId}::uuid`;
        await committed;
      });
      await sleep(100);

      // The phone syncs in that moment: the version is not visible yet.
      const during = syncFormsResponseSchema.parse(
        (await api().get('/sync/forms').set(bearer(enumerator)).expect(200)).body,
      );
      expect(during.versions.some((v) => v.id === versionId)).toBe(false);

      commit();
      await publishing;
      const stored = await prisma.formVersion.findUniqueOrThrow({ where: { id: versionId } });
      // Its publishedAt is BEFORE the serverTime the phone got: a plain
      // "publishedAt > since" would skip it forever.
      expect(stored.publishedAt!.getTime()).toBeLessThan(Date.parse(during.serverTime));

      const next = await api()
        .get(`/sync/forms?since=${encodeURIComponent(during.serverTime)}`)
        .set(bearer(enumerator))
        .expect(200);
      expect(next.body.versions.map((v: { id: string }) => v.id)).toContain(versionId);
    });

    it('rejects a since that is not a usable timestamp with a time zone (400)', async () => {
      for (const since of ['yesterday', '2026-11-19T10:00:00', '0000-01-01T00:00:00Z']) {
        const res = await api().get(`/sync/forms?since=${since}`).set(bearer(enumerator)).expect(400);
        expect(res.body.issues[0].path).toBe('since');
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('POST /sync/submissions', () => {
    it('first upload creates the submission, with the enumerator taken from the token', async () => {
      const item = submission();
      const body = await upload(enumerator, [item]);

      expect(body).toEqual({
        results: [{ index: 0, id: item.id, status: 'created' }],
        summary: { created: 1, duplicate: 0, rejected: 0 },
      });
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: item.id } });
      expect(row).toMatchObject({
        enumeratorId: enumerator.id,
        formVersionId: publishedVersionId,
        answersJson: goodAnswers,
        collectedAt: new Date(item.collectedAt),
      });
    });

    it('an identical retry returns duplicate and stores exactly one row', async () => {
      const batch = [submission(), submission()];
      await upload(enumerator, batch);

      const retry = await upload(enumerator, batch);
      expect(retry).toEqual({
        results: [
          { index: 0, id: batch[0].id, status: 'duplicate' },
          { index: 1, id: batch[1].id, status: 'duplicate' },
        ],
        summary: { created: 0, duplicate: 2, rejected: 0 },
      });
      expect(await prisma.submission.count({ where: { id: { in: batch.map((s) => s.id) } } })).toBe(2);
    });

    it('treats a retry as identical even if JSON key order or time precision differ', async () => {
      // Microseconds: Postgres would round .123999 up to .124, JavaScript cuts it
      // to .123. Storing and comparing the same converted value avoids a false conflict.
      const item = submission({ collectedAt: '2026-11-10T11:30:00.123999+02:00' });
      await upload(enumerator, [item]);
      const reordered = {
        ...item,
        answers: { water_source: 'well', household_size: 4 },
      };
      const retry = await upload(enumerator, [reordered]);
      expect(retry.results[0].status).toBe('duplicate');
    });

    it('accepts upper-case UUIDs (as iOS generates them) and recognises their retries', async () => {
      const lower = randomUUID();
      const item = submission({ id: lower.toUpperCase(), formVersionId: publishedVersionId.toUpperCase() });

      const first = await upload(enumerator, [item]);
      expect(first.results).toEqual([{ index: 0, id: lower, status: 'created' }]);
      const retry = await upload(enumerator, [item]);
      expect(retry.results).toEqual([{ index: 0, id: lower, status: 'duplicate' }]);
      const other = await upload(otherEnumerator, [item]);
      expect(other.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'id_conflict' }] });
      expect(await prisma.submission.count({ where: { id: lower } })).toBe(1);
    });

    it('handles a mixed batch: good items are stored, each bad item is rejected on its own', async () => {
      const good1 = submission();
      const badAnswers = submission({ answers: { household_size: 0, water_source: 'river' } });
      const { collectedAt: _dropped, ...malformed } = submission();
      const withEnumeratorId = { ...submission(), enumeratorId: otherEnumerator.id };
      const good2 = submission();
      // A phone with a broken clock: Postgres cannot store year 0, so this must
      // be rejected on its own instead of failing the whole insert.
      const yearZero = submission({ collectedAt: '0000-06-01T00:00:00Z' });

      const body = await upload(enumerator, [good1, badAnswers, malformed, withEnumeratorId, good2, yearZero]);

      expect(body.results.map((r) => [r.index, r.status])).toEqual([
        [0, 'created'],
        [1, 'rejected'],
        [2, 'rejected'],
        [3, 'rejected'],
        [4, 'created'],
        [5, 'rejected'],
      ]);
      expect(body.summary).toEqual({ created: 2, duplicate: 0, rejected: 4 });

      const errors = (i: number) => {
        const result = body.results[i];
        return result.status === 'rejected' ? result.errors : [];
      };
      expect(errors(1).map((e) => [e.questionId, e.code])).toEqual([
        ['household_size', 'too_small'],
        ['water_source', 'invalid_choice'],
      ]);
      expect(errors(2)).toEqual([
        { questionId: null, code: 'invalid_item', message: expect.stringContaining('collectedAt') },
      ]);
      expect(errors(3)).toEqual([
        { questionId: null, code: 'invalid_item', message: 'Unrecognized key: "enumeratorId"' },
      ]);
      expect(errors(5)).toEqual([
        {
          questionId: null,
          code: 'invalid_item',
          message: 'collectedAt: Must be between the years 1 and 9999 (UTC)',
        },
      ]);

      const stored = await prisma.submission.findMany({
        where: {
          id: { in: [good1.id, badAnswers.id, malformed.id, withEnumeratorId.id, good2.id, yearZero.id] },
        },
      });
      expect(stored.map((s) => s.id).sort()).toEqual([good1.id, good2.id].sort());
    });

    it('rejects unknown and unpublished form versions', async () => {
      const unknown = submission({ formVersionId: randomUUID() });
      const draft = submission({ formVersionId: draftVersionId });
      const body = await upload(enumerator, [unknown, draft]);

      expect(body.results).toEqual([
        {
          index: 0,
          id: unknown.id,
          status: 'rejected',
          errors: [
            {
              questionId: null,
              code: 'unknown_form_version',
              message: `Form version ${unknown.formVersionId} does not exist`,
            },
          ],
        },
        {
          index: 1,
          id: draft.id,
          status: 'rejected',
          errors: [
            {
              questionId: null,
              code: 'form_version_not_published',
              message: `Form version ${draftVersionId} is not published; only published versions accept submissions`,
            },
          ],
        },
      ]);
    });

    it('rejects an oversized, empty or malformed batch as a whole (400)', async () => {
      const tooMany = Array.from({ length: MAX_SYNC_BATCH + 1 }, () => submission());
      const res = await api()
        .post('/sync/submissions')
        .set(bearer(enumerator))
        .send({ submissions: tooMany })
        .expect(400);
      expect(res.body.issues).toEqual([
        { path: 'submissions', message: `Send at most ${MAX_SYNC_BATCH} submissions per batch` },
      ]);
      expect(await prisma.submission.count({ where: { id: { in: tooMany.map((s) => s.id) } } })).toBe(0);

      await api().post('/sync/submissions').set(bearer(enumerator)).send({ submissions: [] }).expect(400);
      await api().post('/sync/submissions').set(bearer(enumerator)).send([submission()]).expect(400);
    });

    it('accepts a full batch of exactly the maximum size', async () => {
      const batch = Array.from({ length: MAX_SYNC_BATCH }, () => submission());
      const body = await upload(enumerator, batch);
      expect(body.summary).toEqual({ created: MAX_SYNC_BATCH, duplicate: 0, rejected: 0 });
    });

    it('rejects an existing id with different content, and keeps the stored row', async () => {
      const item = submission();
      await upload(enumerator, [item]);

      // Each part of the content counts: answers, form version, interview time.
      const changes = [
        { answers: { ...goodAnswers, household_size: 5 } },
        { formVersionId: secondPublishedVersionId },
        { collectedAt: '2026-11-10T09:31:00.000Z' },
      ];
      for (const change of changes) {
        const changed = await upload(enumerator, [{ ...item, ...change }]);
        expect(changed.results[0]).toMatchObject({
          status: 'rejected',
          errors: [{ code: 'id_conflict', message: expect.stringContaining('is already in use') }],
        });
      }
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: item.id } });
      expect(row).toMatchObject({
        answersJson: goodAnswers,
        formVersionId: publishedVersionId,
        collectedAt: new Date(item.collectedAt),
      });
    });

    it('rejects an existing id that belongs to another enumerator', async () => {
      const item = submission();
      await upload(enumerator, [item]);

      const stolen = await upload(otherEnumerator, [item]);
      expect(stolen.results[0]).toMatchObject({
        status: 'rejected',
        errors: [{ code: 'id_conflict', message: expect.stringContaining('is already in use') }],
      });
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.enumeratorId).toBe(enumerator.id);
    });

    it('handles the same id twice in one batch', async () => {
      const item = submission();
      const same = await upload(enumerator, [item, { ...item }]);
      expect(same).toEqual({
        results: [
          { index: 0, id: item.id, status: 'created' },
          { index: 1, id: item.id, status: 'duplicate' },
        ],
        summary: { created: 1, duplicate: 1, rejected: 0 },
      });

      const other = submission();
      const clash = await upload(enumerator, [other, { ...other, answers: { ...goodAnswers, household_size: 9 } }]);
      expect(clash.results.map((r) => r.status)).toEqual(['created', 'rejected']);
      expect(clash.summary).toEqual({ created: 1, duplicate: 0, rejected: 1 });
      expect(await prisma.submission.count({ where: { id: { in: [item.id, other.id] } } })).toBe(2);
    });

    it('compares every copy of an already-stored id with what is stored', async () => {
      const item = submission();
      await upload(enumerator, [item]);

      // A changed copy first, then the exact stored content: only the changed one is wrong.
      const body = await upload(enumerator, [{ ...item, answers: { ...goodAnswers, household_size: 7 } }, item]);
      expect(body.results.map((r) => r.status)).toEqual(['rejected', 'duplicate']);
    });

    it('gives every repeat of a rejected item the same rejection', async () => {
      const item = submission();
      await upload(enumerator, [item]); // stored for `enumerator`

      const body = await upload(otherEnumerator, [item, { ...item }]);
      expect(body.results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
      expect(body.summary).toEqual({ created: 0, duplicate: 0, rejected: 2 });
      for (const result of body.results) {
        expect(result).toMatchObject({ errors: [{ code: 'id_conflict' }] });
      }
    });

    it('rejects every copy when another enumerator stores the same id at the same moment', async () => {
      const item = submission();

      // Another enumerator's insert of this id, held open (not yet committed).
      let commit!: () => void;
      const committed = new Promise<void>((resolve) => (commit = resolve));
      const theirs = prisma.$transaction(async (tx) => {
        await tx.submission.create({
          data: {
            id: item.id,
            formVersionId: publishedVersionId,
            enumeratorId: otherEnumerator.id,
            answersJson: goodAnswers,
            collectedAt: new Date(item.collectedAt),
          },
        });
        await committed;
      });
      await sleep(100);

      // Our upload cannot see their row yet, tries to insert, and has to wait for it.
      const ours = upload(enumerator, [item, { ...item }]);
      await sleep(300);
      commit();
      await theirs;

      const body = await ours;
      expect(body.summary).toEqual({ created: 0, duplicate: 0, rejected: 2 });
      for (const result of body.results) {
        expect(result).toMatchObject({
          status: 'rejected',
          errors: [{ code: 'id_conflict', message: expect.stringContaining('is already in use') }],
        });
      }
      const row = await prisma.submission.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.enumeratorId).toBe(otherEnumerator.id);
    });

    it('stores each item once when the same batch is uploaded twice at the same time', async () => {
      const batch = [submission(), submission(), submission()];
      const [a, b] = await Promise.all([upload(enumerator, batch), upload(enumerator, batch)]);

      batch.forEach((item, i) => {
        expect([a.results[i].status, b.results[i].status].sort()).toEqual(['created', 'duplicate']);
      });
      expect(await prisma.submission.count({ where: { id: { in: batch.map((s) => s.id) } } })).toBe(3);
    });
  });
});
