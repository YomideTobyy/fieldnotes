import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  formDetailSchema,
  formSummarySchema,
  formVersionSchema,
  MAX_CHOICES,
  type FormDefinition,
} from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rethrowDatabaseRule } from '../src/common/database-errors.js';
import { Prisma } from '@fieldnotes/db';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createUserAndLogin, startApp, type TestAccount } from './helpers.js';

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

describe('forms API (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: TestAccount;
  let enumerator: TestAccount;

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    admin = await createUserAndLogin(app, 'ADMIN');
    base = `/projects/${admin.projectId}`;
    enumerator = await createUserAndLogin(app, 'ENUMERATOR');
  });

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());
  const asAdmin = { Authorization: '' };
  beforeAll(() => {
    asAdmin.Authorization = `Bearer ${admin.token}`;
  });

  /** Creates a form as the admin and returns its id. */
  async function createForm(title = 'Household survey'): Promise<string> {
    const res = await api().post(`${base}/forms`).set(asAdmin).send({ title }).expect(201);
    return res.body.id as string;
  }

  /** A form whose version 1 is published with `definition`. */
  async function publishedForm(): Promise<string> {
    const id = await createForm();
    await api().put(`${base}/forms/${id}/versions/1`).set(asAdmin).send({ schemaJson: definition }).expect(200);
    await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(200);
    return id;
  }

  // -------------------------------------------------------------------------
  describe('access control', () => {
    const someId = '01a1eec7-4c93-719f-a3e2-97ccd8e7b3a6';
    // Paths inside the project (base is only known once the tests run).
    const routes: [string, string][] = [
      ['post', '/forms'],
      ['get', '/forms'],
      ['get', `/forms/${someId}`],
      ['put', `/forms/${someId}/versions/1`],
      ['post', `/forms/${someId}/versions`],
      ['post', `/forms/${someId}/versions/1/publish`],
    ];

    it.each(routes)('%s %s without a token -> 401', async (method, path) => {
      await api()[method as 'get'](base + path).expect(401);
    });

    it.each(routes)('%s %s as a field worker (COLLECTOR) -> 403', async (method, path) => {
      await api()
        [method as 'get'](base + path)
        .set('Authorization', `Bearer ${enumerator.token}`)
        .expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('admin: create, list, read', () => {
    it('POST /forms creates the form with an empty draft version 1', async () => {
      const res = await api()
        .post(`${base}/forms`)
        .set(asAdmin)
        .send({ title: '  Water access survey ', description: 'Rural districts' })
        .expect(201);

      const form = formDetailSchema.parse(res.body);
      expect(form.title).toBe('Water access survey');
      expect(form.description).toBe('Rural districts');
      expect(form.createdById).toBe(admin.id);
      expect(form.versions).toHaveLength(1);
      expect(form.versions[0]).toMatchObject({
        version: 1,
        publishedAt: null,
        schemaJson: { questions: [] },
      });
    });

    it('POST /forms rejects an invalid body with clear issues', async () => {
      const res = await api()
        .post(`${base}/forms`)
        .set(asAdmin)
        .send({ title: '   ', owner: 'me' })
        .expect(400);

      expect(res.body.issues).toEqual(
        expect.arrayContaining([
          { path: '', message: 'Unrecognized key: "owner"' },
          { path: 'title', message: 'Required' },
        ]),
      );
    });

    it('GET /forms lists forms with their latest version number and status', async () => {
      const id = await createForm('Listed form');
      const res = await api().get(`${base}/forms`).set(asAdmin).expect(200);

      const forms = formSummarySchema.array().parse(res.body);
      expect(forms.find((f) => f.id === id)?.latestVersion).toEqual({
        version: 1,
        isPublished: false,
        publishedAt: null,
      });
    });

    it('GET /forms/:id returns the form with all its versions', async () => {
      const id = await createForm();
      const res = await api().get(`${base}/forms/${id}`).set(asAdmin).expect(200);
      expect(formDetailSchema.parse(res.body).versions.map((v) => v.version)).toEqual([1]);
    });

    it('GET /forms/:id -> 404 for an unknown form, 400 for a malformed id', async () => {
      await api().get(`${base}/forms/01a1eec7-4c93-719f-a3e2-97ccd8e7b3a6`).set(asAdmin).expect(404);
      const res = await api().get(`${base}/forms/not-a-uuid`).set(asAdmin).expect(400);
      expect(res.body.issues).toEqual([{ path: 'id', message: 'Must be a UUID' }]);
    });

    it('every version route answers 404 for a form that does not exist', async () => {
      const unknown = '01a1eec7-4c93-719f-a3e2-97ccd8e7b3a6';
      const message = `Form ${unknown} not found.`;
      for (const req of [
        api().put(`${base}/forms/${unknown}/versions/1`).send({ schemaJson: definition }),
        api().post(`${base}/forms/${unknown}/versions`),
        api().post(`${base}/forms/${unknown}/versions/1/publish`),
      ]) {
        const res = await req.set(asAdmin).expect(404);
        expect(res.body.message).toBe(message);
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('admin: editing a draft', () => {
    it('PUT replaces the draft definition (validated and normalized)', async () => {
      const id = await createForm();
      const withSpaces = {
        questions: [{ ...definition.questions[0], label: '  People in household  ' }],
      };
      const res = await api()
        .put(`${base}/forms/${id}/versions/1`)
        .set(asAdmin)
        .send({ schemaJson: withSpaces })
        .expect(200);

      const version = formVersionSchema.parse(res.body);
      expect(version.schemaJson.questions[0]).toMatchObject({ label: 'People in household' });
    });

    it('PUT rejects a definition that fails the shared schema, saying why', async () => {
      const id = await createForm();
      const bad = {
        questions: [
          { id: 'q1', type: 'yes_no', label: 'Q1', required: true },
          { id: 'q1', type: 'single_choice', label: 'Q2', required: true, choices: [{ id: 'a', label: 'A' }] },
        ],
      };
      const res = await api()
        .put(`${base}/forms/${id}/versions/1`)
        .set(asAdmin)
        .send({ schemaJson: bad })
        .expect(400);

      expect(res.body.issues).toEqual(
        expect.arrayContaining([
          { path: 'schemaJson.questions.1.choices', message: 'Choice questions need at least two choices' },
        ]),
      );
    });

    it('PUT -> 404 for a version that does not exist, 400 for a bad version number', async () => {
      const id = await createForm();
      await api().put(`${base}/forms/${id}/versions/7`).set(asAdmin).send({ schemaJson: definition }).expect(404);
      const res = await api()
        .put(`${base}/forms/${id}/versions/01`)
        .set(asAdmin)
        .send({ schemaJson: definition })
        .expect(400);
      expect(res.body.issues[0].path).toBe('version');
    });

    it('accepts a large form (well over Express\'s default 100 kB body limit)', async () => {
      const districts = Array.from({ length: MAX_CHOICES }, (_, i) => ({
        id: `d${i}`,
        label: `District number ${i} of the province`,
      }));
      const big = {
        questions: Array.from({ length: 12 }, (_, i) => ({
          id: `district_${i}`,
          type: 'single_choice',
          label: `District ${i}`,
          required: false,
          choices: districts,
        })),
      };
      expect(JSON.stringify(big).length).toBeGreaterThan(300_000);

      const id = await createForm();
      await api().put(`${base}/forms/${id}/versions/1`).set(asAdmin).send({ schemaJson: big }).expect(200);
    });

    it('rejects a body over the 1 MB limit with 413', async () => {
      const id = await createForm();
      const huge = { schemaJson: { questions: [] }, padding: 'x'.repeat(1_100_000) };
      await api().put(`${base}/forms/${id}/versions/1`).set(asAdmin).send(huge).expect(413);
    });
  });

  // -------------------------------------------------------------------------
  describe('admin: publishing', () => {
    it('refuses to publish an empty form (422)', async () => {
      const id = await createForm();
      const res = await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(422);

      expect(res.body.message).toBe(
        'Version 1 cannot be published until its form definition is valid.',
      );
      expect(res.body.issues).toEqual([
        { path: 'schemaJson.questions', message: 'A form needs at least one question' },
      ]);
    });

    it('refuses to publish an invalid definition (422)', async () => {
      // The API never stores an invalid definition, so put one in directly.
      const id = await createForm();
      await prisma.formVersion.update({
        where: { formId_version: { formId: id, version: 1 } },
        data: { schemaJson: { questions: [{ id: 'Bad Id', type: 'yes_no', label: 'Q', required: true }] } },
      });

      const res = await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(422);
      expect(res.body.issues[0].path).toBe('schemaJson.questions.0.id');
      const stillDraft = await prisma.formVersion.findUnique({
        where: { formId_version: { formId: id, version: 1 } },
      });
      expect(stillDraft?.publishedAt).toBeNull();
    });

    it('publishes a valid draft, then refuses to publish it again (409)', async () => {
      const id = await createForm();
      await api().put(`${base}/forms/${id}/versions/1`).set(asAdmin).send({ schemaJson: definition }).expect(200);

      const res = await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(200);
      expect(formVersionSchema.parse(res.body).publishedAt).not.toBeNull();

      const list = await api().get(`${base}/forms`).set(asAdmin).expect(200);
      expect(list.body.find((f: { id: string }) => f.id === id).latestVersion.isPublished).toBe(true);

      await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(409);
    });

    it('rejects editing a published version (409)', async () => {
      const id = await createForm();
      await api().put(`${base}/forms/${id}/versions/1`).set(asAdmin).send({ schemaJson: definition }).expect(200);
      await api().post(`${base}/forms/${id}/versions/1/publish`).set(asAdmin).expect(200);

      const res = await api()
        .put(`${base}/forms/${id}/versions/1`)
        .set(asAdmin)
        .send({ schemaJson: { questions: [definition.questions[0]] } })
        .expect(409);
      expect(res.body.message).toBe(
        `Version 1 is published and can no longer be changed. Create a new draft with POST ${base}/forms/${id}/versions.`,
      );
    });

    it('points to the existing draft when you edit a published version', async () => {
      const id = await publishedForm();
      await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);

      const res = await api()
        .put(`${base}/forms/${id}/versions/1`)
        .set(asAdmin)
        .send({ schemaJson: definition })
        .expect(409);
      expect(res.body.message).toBe(
        `Version 1 is published and can no longer be changed. Edit the draft instead: PUT ${base}/forms/${id}/versions/2.`,
      );
    });

    it('refuses to publish a version that changes the type of an existing question id (422)', async () => {
      const id = await publishedForm(); // water_source is a single_choice question in v1
      await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);
      const retyped = {
        questions: [
          definition.questions[0],
          { id: 'water_source', type: 'short_text', label: 'Water source (describe)', required: true },
        ],
      };
      await api().put(`${base}/forms/${id}/versions/2`).set(asAdmin).send({ schemaJson: retyped }).expect(200);

      const res = await api().post(`${base}/forms/${id}/versions/2/publish`).set(asAdmin).expect(422);
      expect(res.body.issues).toEqual([
        {
          path: 'schemaJson.questions.1.type',
          message:
            'Question id "water_source" was a single_choice question in version 1, so it cannot ' +
            'become short_text. Keep the type, or use a new id for a new question.',
        },
      ]);
    });
  });

  // -------------------------------------------------------------------------
  describe('admin: new drafts', () => {
    it('POST /forms/:id/versions copies the latest version into a new draft', async () => {
      const id = await publishedForm();
      const res = await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);

      const draft = formVersionSchema.parse(res.body);
      expect(draft.version).toBe(2);
      expect(draft.publishedAt).toBeNull();
      expect(draft.schemaJson).toEqual(definition);

      // The list now reports the newest version: the unpublished draft.
      const list = await api().get(`${base}/forms`).set(asAdmin).expect(200);
      expect(list.body.find((f: { id: string }) => f.id === id).latestVersion).toEqual({
        version: 2,
        isPublished: false,
        publishedAt: null,
      });
    });

    it('rejects creating a second draft (409)', async () => {
      const id = await publishedForm();
      await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);

      const res = await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(409);
      expect(res.body.message).toBe(
        'This form already has a draft (version 2). Edit or publish it before starting another one.',
      );
    });

    it('rejects a new draft while version 1 is still a draft (409)', async () => {
      const id = await createForm();
      await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(409);
    });

    it('lets only one of several simultaneous "new draft" requests win', async () => {
      const id = await publishedForm();

      // Hold the form's row lock for a moment, so all five requests really
      // overlap: they pile up while it is held, then compete when it is released.
      const busy = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Form" WHERE "id" = ${id}::uuid FOR UPDATE`;
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      await new Promise((resolve) => setTimeout(resolve, 100));

      const [results] = await Promise.all([
        Promise.all(
          Array.from({ length: 5 }, () => api().post(`${base}/forms/${id}/versions`).set(asAdmin)),
        ),
        busy,
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await prisma.formVersion.count({ where: { formId: id, publishedAt: null } })).toBe(1);
      // The API's own row lock makes the losers wait and then fail its check, so
      // they get the clear API message, not the database backstop's.
      for (const loser of results.filter((r) => r.status === 409)) {
        expect(loser.body.message).toBe(
          'This form already has a draft (version 2). Edit or publish it before starting another one.',
        );
      }
    });

    it('edits and publishes version 2 while version 1 stays unchanged', async () => {
      const id = await publishedForm();
      await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);
      const v2 = { questions: [...definition.questions, { id: 'has_toilet', type: 'yes_no', label: 'Toilet?', required: false }] };
      await api().put(`${base}/forms/${id}/versions/2`).set(asAdmin).send({ schemaJson: v2 }).expect(200);
      await api().post(`${base}/forms/${id}/versions/2/publish`).set(asAdmin).expect(200);

      const res = await api().get(`${base}/forms/${id}`).set(asAdmin).expect(200);
      const form = formDetailSchema.parse(res.body);
      expect(form.versions.map((v) => [v.version, v.schemaJson.questions.length])).toEqual([
        [1, 2],
        [2, 3],
      ]);
      expect(form.versions.every((v) => v.publishedAt !== null)).toBe(true);

      // The next draft starts from version 2 (the latest), not version 1.
      const v3 = await api().post(`${base}/forms/${id}/versions`).set(asAdmin).expect(201);
      expect(formVersionSchema.parse(v3.body)).toMatchObject({ version: 3, schemaJson: v2 });
    });
  });

  // -------------------------------------------------------------------------
  // These bypass the API on purpose: they show the database rules still hold.
  describe('database backstops (bypassing the API)', () => {
    async function publishedVersionId(): Promise<{ formId: string; versionId: string }> {
      const formId = await createForm();
      await api().put(`${base}/forms/${formId}/versions/1`).set(asAdmin).send({ schemaJson: definition }).expect(200);
      const res = await api().post(`${base}/forms/${formId}/versions/1/publish`).set(asAdmin).expect(200);
      return { formId, versionId: res.body.id as string };
    }

    it('a trigger blocks changing or deleting a published version', async () => {
      const { versionId } = await publishedVersionId();
      await expect(
        prisma.formVersion.update({ where: { id: versionId }, data: { schemaJson: { questions: [] } } }),
      ).rejects.toThrow(/is published and cannot be changed/);
      await expect(prisma.formVersion.delete({ where: { id: versionId } })).rejects.toThrow(
        /is published and cannot be changed/,
      );
    });

    it('a unique index blocks a second draft, however it is written', async () => {
      const formId = await createForm(); // version 1 is a draft
      await expect(
        prisma.formVersion.create({ data: { formId, version: 2, schemaJson: { questions: [] } } }),
      ).rejects.toThrow(/FormVersion_one_draft_per_form/);

      // Moving another form's draft over (an UPDATE, not an INSERT) is blocked too.
      const otherFormId = await createForm();
      await expect(
        prisma.formVersion.update({
          where: { formId_version: { formId: otherFormId, version: 1 } },
          data: { formId, version: 2 },
        }),
      ).rejects.toThrow(/FormVersion_one_draft_per_form/);
    });

    it('a CHECK constraint blocks publishing a version without questions', async () => {
      const formId = await createForm();
      await expect(
        prisma.formVersion.update({
          where: { formId_version: { formId, version: 1 } },
          data: { publishedAt: new Date() },
        }),
      ).rejects.toThrow(/FormVersion_published_has_questions/);
    });
  });

  // -------------------------------------------------------------------------
  // If a request ever slips past the API's own checks and hits a database rule,
  // the client must get a clear 409, not a 500. Use real errors from the database.
  describe('mapping database rule errors to HTTP errors', () => {
    async function errorFrom(promise: Promise<unknown>): Promise<unknown> {
      try {
        await promise;
      } catch (error) {
        return error;
      }
      throw new Error('expected the database to refuse this');
    }

    it('turns each database rule into a 409 with the rule\'s message', async () => {
      const formId = await createForm();
      const published = await publishedForm();

      const cases: [Promise<unknown>, string][] = [
        [
          prisma.formVersion.create({ data: { formId, version: 2, schemaJson: { questions: [] } } }),
          'The database refused this change: a form can only have one draft version at a time',
        ],
        [
          prisma.formVersion.update({
            where: { formId_version: { formId: published, version: 1 } },
            data: { schemaJson: { questions: [] } },
          }),
          'The database refused this change: FormVersion',
        ],
        [
          prisma.formVersion.update({
            where: { formId_version: { formId, version: 1 } },
            data: { publishedAt: new Date() },
          }),
          'The database refused this change: new row for relation "FormVersion" violates check constraint',
        ],
      ];
      for (const [attempt, expected] of cases) {
        const error = await errorFrom(attempt);
        expect(() => rethrowDatabaseRule(error)).toThrow(ConflictException);
        expect(() => rethrowDatabaseRule(error)).toThrow(expected);
      }
    });

    it('turns a transaction timeout into 503 and leaves other errors alone', async () => {
      const timeout = new Prisma.PrismaClientKnownRequestError('Unable to start a transaction', {
        code: 'P2028',
        clientVersion: Prisma.prismaVersion.client,
      });
      expect(() => rethrowDatabaseRule(timeout)).toThrow(ServiceUnavailableException);

      const notFound = await errorFrom(
        prisma.formVersion.update({
          where: { id: '01a1eec7-4c93-719f-a3e2-97ccd8e7b3a6' },
          data: { schemaJson: {} },
        }),
      );
      expect(() => rethrowDatabaseRule(notFound)).toThrow(notFound as Error);
    });
  });
});
