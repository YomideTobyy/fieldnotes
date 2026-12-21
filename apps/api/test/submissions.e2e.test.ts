import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { submissionPageSchema, submissionViewSchema, type FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createUserAndLogin, startApp, type TestAccount } from './helpers.js';

/** This file's project: every project route starts with it. */
let base = '';

const v1: FormDefinition = {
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
// Version 2 rewords a question and adds two; ids stay stable.
const v2: FormDefinition = {
  questions: [
    v1.questions[0],
    { ...v1.questions[1], label: 'People living here' },
    v1.questions[2],
    {
      id: 'assets',
      type: 'multiple_choice',
      label: 'Assets',
      required: false,
      choices: [
        { id: 'radio', label: 'Radio' },
        { id: 'phone', label: 'Phone' },
      ],
    },
    { id: 'consent', type: 'yes_no', label: 'Consent given', required: true },
  ],
};

/** Parses CSV where every field is quoted (as the export writes it). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else {
      cell += ch;
    }
  }
  return rows;
}

describe('submissions API (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: TestAccount;
  let alice: TestAccount;
  let bob: TestAccount;
  let formId: string;
  let v1Id: string;
  let v2Id: string;
  let otherFormId: string;
  let otherVersionId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = () => ({ Authorization: `Bearer ${admin.token}` });

  async function upload(user: { token: string }, items: object[]) {
    const res = await api()
      .post('/sync/submissions')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ submissions: items })
      .expect(200);
    expect(res.body.summary.rejected).toBe(0);
  }

  /** Every page of GET /submissions?<query>, following nextCursor. */
  async function allPages(query: string): Promise<{ id: string; collectedAt: string }[]> {
    const items = [];
    let cursor: string | null = null;
    do {
      const qs = cursor ? `${query}&cursor=${encodeURIComponent(cursor)}` : query;
      const res = await api().get(`${base}/submissions?${qs}`).set(asAdmin()).expect(200);
      const page = submissionPageSchema.parse(res.body);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
    alice = await createUserAndLogin(app, 'ENUMERATOR', 'alice@example.com');
    bob = await createUserAndLogin(app, 'ENUMERATOR', 'bob@example.com');

    // Form with versions 1 and 2, both published.
    const form = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Household Survey (2026)' }).expect(201);
    formId = form.body.id;
    v1Id = form.body.versions[0].id;
    await api().put(`${base}/forms/${formId}/versions/1`).set(asAdmin()).send({ schemaJson: v1 }).expect(200);
    await api().post(`${base}/forms/${formId}/versions/1/publish`).set(asAdmin()).expect(200);
    const draft = await api().post(`${base}/forms/${formId}/versions`).set(asAdmin()).expect(201);
    v2Id = draft.body.id;
    await api().put(`${base}/forms/${formId}/versions/2`).set(asAdmin()).send({ schemaJson: v2 }).expect(200);
    await api().post(`${base}/forms/${formId}/versions/2/publish`).set(asAdmin()).expect(200);

    const other = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Other form' }).expect(201);
    otherFormId = other.body.id;
    otherVersionId = other.body.versions[0].id;
    await api().put(`${base}/forms/${otherFormId}/versions/1`).set(asAdmin()).send({ schemaJson: v1 }).expect(200);
    await api().post(`${base}/forms/${otherFormId}/versions/1/publish`).set(asAdmin()).expect(200);

    // Seven submissions: alice x4 on the main form (v1 and v2), bob x2, one on the other form.
    const v1Answers = { respondent: 'A', size: 3, water: 'well' };
    const v2Answers = { respondent: 'B', size: 5, water: 'piped', assets: ['radio', 'phone'], consent: true };
    await upload(alice, [
      { id: randomUUID(), formVersionId: v1Id, answers: v1Answers, collectedAt: '2026-11-01T08:00:00.000Z' },
      { id: randomUUID(), formVersionId: v1Id, answers: v1Answers, collectedAt: '2026-11-02T08:00:00.000Z' },
      // Two with exactly the same time: pages must not lose or repeat either.
      { id: randomUUID(), formVersionId: v2Id, answers: v2Answers, collectedAt: '2026-11-03T08:00:00.000Z' },
      { id: randomUUID(), formVersionId: v2Id, answers: v2Answers, collectedAt: '2026-11-03T08:00:00.000Z' },
    ]);
    await upload(bob, [
      { id: randomUUID(), formVersionId: v2Id, answers: v2Answers, collectedAt: '2026-11-04T08:00:00.000Z' },
      { id: randomUUID(), formVersionId: v2Id, answers: v2Answers, collectedAt: '2026-11-05T08:00:00.000Z' },
    ]);
    await upload(bob, [
      { id: randomUUID(), formVersionId: otherVersionId, answers: v1Answers, collectedAt: '2026-11-06T08:00:00.000Z' },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  // -------------------------------------------------------------------------
  describe('access control', () => {
    const routes = ['/submissions', `/submissions/${randomUUID()}`, `/submissions/export.csv?formId=${randomUUID()}`];

    it.each(routes)('GET %s without a token -> 401', async (path) => {
      await api().get(base + path).expect(401);
    });

    it('a field worker (COLLECTOR) cannot export', async () => {
      await api().get(`${base}/submissions/export.csv?formId=${randomUUID()}`).set('Authorization', `Bearer ${alice.token}`).expect(403);
    });

    it("a field worker sees only their own submissions, whatever they filter by", async () => {
      const as = { Authorization: `Bearer ${alice.token}` };
      const all = submissionPageSchema.parse((await api().get(`${base}/submissions`).set(as).expect(200)).body);
      expect(all.items.length).toBeGreaterThan(0);
      expect(all.items.every((s) => s.enumeratorId === alice.id)).toBe(true);
      // Asking for Bob's explicitly gives nothing, not Bob's.
      const asked = submissionPageSchema.parse(
        (await api().get(`${base}/submissions?enumeratorId=${bob.id}`).set(as).expect(200)).body,
      );
      expect(asked.items).toEqual([]);
      // One of Bob's by id: not found (as if it didn't exist).
      const bobs = submissionPageSchema.parse(
        (await api().get(`${base}/submissions?enumeratorId=${bob.id}`).set(asAdmin()).expect(200)).body,
      );
      expect(bobs.items.length).toBeGreaterThan(0);
      await api().get(`${base}/submissions/${bobs.items[0]!.id}`).set(as).expect(404);
      await api().get(`${base}/submissions/${all.items[0]!.id}`).set(as).expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('GET /submissions', () => {
    it('lists newest first with enumerator name and form title, never a password hash', async () => {
      const res = await api().get(`${base}/submissions`).set(asAdmin()).expect(200);
      const page = submissionPageSchema.parse(res.body);

      expect(page.items).toHaveLength(7);
      expect(page.nextCursor).toBeNull();
      const times = page.items.map((s) => s.collectedAt);
      expect(times).toEqual([...times].sort().reverse());
      expect(page.items[0]).toMatchObject({ formTitle: 'Other form', enumeratorName: 'Test ENUMERATOR' });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$argon2/);
    });

    it('pages with a cursor: every row exactly once, in order, even with equal timestamps', async () => {
      const paged = await allPages('limit=2');
      const unpaged = (await api().get(`${base}/submissions?limit=200`).set(asAdmin()).expect(200)).body.items;

      expect(paged.map((s) => s.id)).toEqual(unpaged.map((s: { id: string }) => s.id));
      expect(new Set(paged.map((s) => s.id)).size).toBe(7);
    });

    it('defaults to 50 per page and allows at most 200', async () => {
      await prisma.submission.createMany({
        data: Array.from({ length: 60 }, (_, i) => ({
          id: randomUUID(),
          formVersionId: otherVersionId,
          enumeratorId: bob.id,
          answersJson: { respondent: 'X', size: 1, water: 'well' },
          collectedAt: new Date(Date.UTC(2025, 0, 1, 0, i)),
        })),
      });
      const res = await api().get(`${base}/submissions?formId=${otherFormId}`).set(asAdmin()).expect(200);
      expect(res.body.items).toHaveLength(50);
      expect(res.body.nextCursor).not.toBeNull();
      expect((await allPages(`formId=${otherFormId}`)).length).toBe(61);

      await api().get(`${base}/submissions?limit=201`).set(asAdmin()).expect(400);
      await api().get(`${base}/submissions?limit=0`).set(asAdmin()).expect(400);
    });

    it('filters by form, version, enumerator and collectedAt range (combined with AND)', async () => {
      const count = async (query: string) => (await allPages(query)).length;
      expect(await count(`formId=${formId}`)).toBe(6);
      expect(await count(`formVersionId=${v1Id}`)).toBe(2);
      expect(await count(`enumeratorId=${alice.id}`)).toBe(4);
      expect(await count(`formId=${formId}&enumeratorId=${bob.id}`)).toBe(2);
      expect(
        await count('collectedFrom=2026-11-02T08:00:00Z&collectedTo=2026-11-04T08:00:00Z'),
      ).toBe(4); // both ends inclusive
      expect(await count(`enumeratorId=${alice.id}&collectedFrom=2026-11-03T00:00:00%2B02:00`)).toBe(2);
    });

    it('rejects bad filters and cursors with clear 400s', async () => {
      const issues = async (query: string) =>
        (await api().get(`${base}/submissions?${query}`).set(asAdmin()).expect(400)).body.issues;

      expect(await issues('formId=nope')).toEqual([expect.objectContaining({ path: 'formId' })]);
      expect(await issues('collectedFrom=yesterday')).toEqual([expect.objectContaining({ path: 'collectedFrom' })]);
      expect(await issues('collectedFrom=2026-11-05T00:00:00Z&collectedTo=2026-11-01T00:00:00Z')).toEqual([
        { path: 'collectedTo', message: 'collectedFrom must not be after collectedTo' },
      ]);
      expect(await issues('cursor=not-a-cursor')).toEqual([
        { path: 'cursor', message: 'Invalid cursor: pass back nextCursor unchanged' },
      ]);
    });
  });

  // -------------------------------------------------------------------------
  describe('GET /submissions/:id', () => {
    it('returns one submission with names, not hashes', async () => {
      const [first] = (await api().get(`${base}/submissions?formVersionId=${v1Id}`).set(asAdmin()).expect(200)).body.items;
      const res = await api().get(`${base}/submissions/${first.id}`).set(asAdmin()).expect(200);

      expect(submissionViewSchema.strict().parse(res.body)).toEqual({
        id: first.id,
        formId,
        formTitle: 'Household Survey (2026)',
        formVersionId: v1Id,
        version: 1,
        enumeratorId: alice.id,
        enumeratorName: 'Test ENUMERATOR',
        answers: { respondent: 'A', size: 3, water: 'well' },
        collectedAt: '2026-11-02T08:00:00.000Z',
        receivedAt: expect.any(String),
        participant: null,
      });
    });

    it('404 for an unknown id, 400 for a malformed one', async () => {
      await api().get(`${base}/submissions/${randomUUID()}`).set(asAdmin()).expect(404);
      await api().get(`${base}/submissions/123`).set(asAdmin()).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('GET /submissions/export.csv', () => {
    async function exportCsv(id: string) {
      const res = await api()
        .get(`${base}/submissions/export.csv?formId=${id}`)
        .set(asAdmin())
        .buffer(true)
        .parse((response, done) => {
          let data = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => (data += chunk));
          response.on('end', () => done(null, data));
        })
        .expect(200);
      return { res, text: res.body as string };
    }

    it('streams a CSV: fixed columns, then one per question label of the latest version', async () => {
      const { res, text } = await exportCsv(formId);

      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="household-survey-2026-submissions.csv"',
      );
      expect(text.startsWith('﻿')).toBe(true);

      const [header, ...rows] = parseCsv(text.slice(1));
      expect(header).toEqual([
        'submission_id',
        'version',
        'enumerator',
        'collected_at',
        'received_at',
        'Respondent name',
        'People living here', // the label from version 2, the latest
        'Water source',
        'Assets',
        'Consent given',
      ]);
      expect(rows).toHaveLength(6); // only this form, oldest first
      expect(rows.map((r) => r[1])).toEqual(['1', '1', '2', '2', '2', '2']);
      // A version 1 row: matched by question id; no answers for questions it did not have.
      expect(rows[0].slice(5)).toEqual(['A', '3', 'Well', '', '']);
      // A version 2 row: choices as labels, yes/no as words.
      expect(rows[2].slice(5)).toEqual(['B', '5', 'Piped', 'Radio; Phone', 'yes']);
    });

    it('neutralises spreadsheet formulas and escapes quotes and line breaks', async () => {
      const nasty = [
        '=HYPERLINK("http://evil.example","click")',
        '+SUM(A1:A9)',
        '-2+3',
        '@cmd',
        'He said "hi", then left\nnext line',
      ];
      const form = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Injection test' }).expect(201);
      await api().put(`${base}/forms/${form.body.id}/versions/1`).set(asAdmin()).send({ schemaJson: v1 }).expect(200);
      await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(asAdmin()).expect(200);
      await upload(
        alice,
        nasty.map((respondent, i) => ({
          id: randomUUID(),
          formVersionId: form.body.versions[0].id,
          answers: { respondent, size: -2, water: 'well' },
          collectedAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
        })),
      );

      const [, ...rows] = parseCsv((await exportCsv(form.body.id)).text.slice(1));
      expect(rows.map((r) => r[5])).toEqual([
        `'=HYPERLINK("http://evil.example","click")`,
        `'+SUM(A1:A9)`,
        `'-2+3`,
        `'@cmd`,
        'He said "hi", then left\nnext line',
      ]);
      // A genuine negative number stays a number.
      expect(rows.every((r) => r[6] === '-2')).toBe(true);
    });

    it('neutralises formulas hidden after a ";" or a line break (Excel with ";" as list separator)', async () => {
      // Where Windows uses ";" as the list separator (e.g. South Africa), Excel
      // splits cells on ";" and line breaks, so these would start new cells.
      const cases: [string, string][] = [
        ['x;=1+1;', "x;'=1+1;"],
        ['a\n=1+1;', "a\n'=1+1;"],
        ['a\r=7+7;', "a\r'=7+7;"],
        ['a;"x";=6+6;', `a;"x";'=6+6;`],
        ['a; =4+4', "a; '=4+4"],
        ['a;@SUM(11);', "a;'@SUM(11);"],
        ['a;-10+10;', "a;'-10+10;"],
        ['＝1+1', "'＝1+1"], // full-width "=" at the start
        ['Water; well; fine', 'Water; well; fine'], // ordinary text is left alone
      ];
      const form = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Separator test' }).expect(201);
      await api().put(`${base}/forms/${form.body.id}/versions/1`).set(asAdmin()).send({ schemaJson: v1 }).expect(200);
      await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(asAdmin()).expect(200);
      await upload(
        alice,
        cases.map(([respondent], i) => ({
          id: randomUUID(),
          formVersionId: form.body.versions[0].id,
          answers: { respondent, size: 1, water: 'well' },
          collectedAt: new Date(Date.UTC(2026, 10, 2, 0, i)).toISOString(),
        })),
      );

      const [, ...rows] = parseCsv((await exportCsv(form.body.id)).text.slice(1));
      expect(rows.map((r) => r[5])).toEqual(cases.map(([, expected]) => expected));
    });

    it('streams large exports completely (more rows than one 500-row batch)', async () => {
      const form = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Big form' }).expect(201);
      await api().put(`${base}/forms/${form.body.id}/versions/1`).set(asAdmin()).send({ schemaJson: v1 }).expect(200);
      await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(asAdmin()).expect(200);
      await prisma.submission.createMany({
        data: Array.from({ length: 1050 }, (_, i) => ({
          id: randomUUID(),
          formVersionId: form.body.versions[0].id,
          enumeratorId: bob.id,
          answersJson: { respondent: `R${i}`, size: 1, water: 'well' },
          // Some identical times, so batches also break inside a tie.
          collectedAt: new Date(Date.UTC(2025, 5, 1, 0, Math.floor(i / 3))),
        })),
      });

      const [, ...rows] = parseCsv((await exportCsv(form.body.id)).text.slice(1));
      expect(rows).toHaveLength(1050);
      expect(new Set(rows.map((r) => r[0])).size).toBe(1050);
    });

    it('needs a valid formId: 400 missing or malformed, 404 unknown, 409 never published', async () => {
      await api().get(`${base}/submissions/export.csv`).set(asAdmin()).expect(400);
      await api().get(`${base}/submissions/export.csv?formId=x`).set(asAdmin()).expect(400);
      await api().get(`${base}/submissions/export.csv?formId=${randomUUID()}`).set(asAdmin()).expect(404);
      const unpublished = await api().post(`${base}/forms`).set(asAdmin()).send({ title: 'Draft only' }).expect(201);
      await api().get(`${base}/submissions/export.csv?formId=${unpublished.body.id}`).set(asAdmin()).expect(409);
    });
  });
});
