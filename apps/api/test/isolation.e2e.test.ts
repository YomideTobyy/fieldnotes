import { createHash, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, turnOnAi, type TestAccount } from './helpers.js';

// Project isolation: the most important property of a server shared by many
// research projects. Two projects, A and B, each with a research lead (OWNER)
// and a field worker (COLLECTOR). Everything here is done by A's people
// against B's things, with B's real ids (as if guessed or leaked), along every
// route that exists. None of it may read, list, change or create anything in B.
//
// Each route is tried two ways, one for each of the two locks:
//  - through B's URL (/projects/B/...): AccessGuard must refuse (not a member);
//  - through A's own URL with B's ids (/projects/A/forms/<B's form>): the
//    guard lets A's member in, so the service's query must not find B's thing.

const definition: FormDefinition = {
  questions: [
    { id: 'size', type: 'number', label: 'Household size', required: true },
    { id: 'notes', type: 'short_text', label: 'Notes', required: false },
  ],
};

describe('project isolation (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (account: TestAccount) => ({ Authorization: `Bearer ${account.token}` });

  // Project A (the "attacker" side) and project B (the target).
  let ownerA: TestAccount;
  let workerA: TestAccount;
  let ownerB: TestAccount;
  let workerB: TestAccount;
  let projectA: string;
  let projectB: string;
  // B's things.
  const b = {
    formId: '',
    versionId: '',
    draftVersion: 2,
    submissionId: '',
    exportId: '',
    analysisId: '',
    joinCode: '',
    // Phase 6: a participant, a recorded interview and its uploaded recording.
    participantId: '',
    interviewId: '',
    recordingId: '',
    guideFormId: '',
  };
  // A's own published form (for the "own URL, other project's version" uploads).
  let formA = '';

  /** Creates a form with `definition`, publishes version 1; returns its ids. */
  async function publishedForm(owner: TestAccount, projectId: string, title: string) {
    const base = `/projects/${projectId}`;
    const form = await api().post(`${base}/forms`).set(as(owner)).send({ title }).expect(201);
    await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(owner)).send({ schemaJson: definition }).expect(200);
    const published = await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(owner)).expect(200);
    return { formId: form.body.id as string, versionId: published.body.id as string };
  }

  /** What B holds, counted: must be exactly the same after every attack. */
  async function snapshotB() {
    const forms = await prisma.form.findMany({
      where: { projectId: projectB },
      include: { versions: { orderBy: { version: 'asc' } } },
      orderBy: { id: 'asc' },
    });
    return JSON.stringify({
      forms,
      submissions: await prisma.submission.count({ where: { formVersion: { form: { projectId: projectB } } } }),
      // Phase 11b: nothing of B voided or erased.
      voidedSubmissions: await prisma.submission.count({ where: { formVersion: { form: { projectId: projectB } }, voidedAt: { not: null } } }),
      interviews: await prisma.interview.count({ where: { participant: { projectId: projectB } } }),
      voidedInterviews: await prisma.interview.count({ where: { participant: { projectId: projectB }, voidedAt: { not: null } } }),
      erased: await prisma.erasedItem.count({ where: { projectId: projectB } }),
      exports: await prisma.export.count({ where: { form: { projectId: projectB } } }),
      analyses: await prisma.analysis.count({ where: { projectId: projectB } }),
      transcripts: await prisma.transcript.findMany({ where: { interview: { participant: { projectId: projectB } } } }),
      members: await prisma.projectMember.findMany({ where: { projectId: projectB }, orderBy: { userId: 'asc' } }),
      project: await prisma.project.findUnique({ where: { id: projectB } }),
      aiRecord: await prisma.projectAiRecord.count({ where: { projectId: projectB } }),
    });
  }

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    ownerA = await createAccount(app, 'Lead A');
    workerA = await createAccount(app, 'Worker A');
    ownerB = await createAccount(app, 'Lead B');
    workerB = await createAccount(app, 'Worker B');
    projectA = await createProject(app, ownerA, 'Project A');
    projectB = await createProject(app, ownerB, 'Project B');
    await addMember(app, projectA, workerA.id, 'COLLECTOR');
    await addMember(app, projectB, workerB.id, 'COLLECTOR');
    await turnOnAi(app, projectA, projectB);

    // B: a published form with a draft version 2, a submission, an export,
    // an analysis, and a join code.
    Object.assign(b, await publishedForm(ownerB, projectB, 'B secret survey'));
    await api().post(`/projects/${projectB}/forms/${b.formId}/versions`).set(as(ownerB)).expect(201);
    b.submissionId = randomUUID();
    const sent = await api()
      .post('/sync/submissions')
      .set(as(workerB))
      .send({
        submissions: [
          { id: b.submissionId, formVersionId: b.versionId, answers: { size: 4, notes: 'B private note' }, collectedAt: new Date().toISOString() },
        ],
      })
      .expect(200);
    expect(sent.body.summary.created).toBe(1);
    b.exportId = (await api().post(`/projects/${projectB}/forms/${b.formId}/exports`).set(as(ownerB)).expect(202)).body.id;
    b.analysisId = (
      await api().post(`/projects/${projectB}/forms/${b.formId}/analyses`).set(as(ownerB)).send({ questionId: 'notes' }).expect(202)
    ).body.id;
    b.joinCode = (await api().post(`/projects/${projectB}/join-code`).set(as(ownerB)).expect(200)).body.joinCode;

    // B: a participant with a recorded interview, its audio uploaded.
    await api().patch(`/projects/${projectB}/members/${workerB.id}`).set(as(ownerB)).send({ participantPrefix: 'WB' }).expect(200);
    const guideForm = await api().post(`/projects/${projectB}/forms`).set(as(ownerB)).send({ title: 'B secret guide', kind: 'INTERVIEW_GUIDE' }).expect(201);
    await api()
      .put(`/projects/${projectB}/forms/${guideForm.body.id}/versions/1`)
      .set(as(ownerB))
      .send({ schemaJson: { questions: [{ id: 'story', type: 'long_text', label: 'Your story', required: false }] } })
      .expect(200);
    const guide = await api().post(`/projects/${projectB}/forms/${guideForm.body.id}/versions/1/publish`).set(as(ownerB)).expect(200);
    b.guideFormId = guideForm.body.id;
    b.participantId = randomUUID();
    const participant = { id: b.participantId, projectId: projectB, code: 'WB-001', consentDate: '2026-11-20', recordingConsent: true, createdAt: new Date().toISOString() };
    await api().post('/sync/participants').set(as(workerB)).send({ participants: [participant] }).expect(200);
    const audio = Buffer.from('B private voice');
    b.interviewId = randomUUID();
    b.recordingId = randomUUID();
    const sentInterview = await api()
      .post('/sync/interviews')
      .set(as(workerB))
      .send({
        interviews: [
          {
            id: b.interviewId,
            participantId: b.participantId,
            formVersionId: guide.body.id,
            startedAt: '2026-11-20T10:00:00.000Z',
            endedAt: '2026-11-20T10:30:00.000Z',
            entries: [{ key: 'q1', questionId: 'story', parentKey: null, prompt: null, notes: 'B private note' }],
            recordings: [
              { id: b.recordingId, entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 1000, byteSize: audio.length, sha256: createHash('sha256').update(audio).digest('hex') },
            ],
          },
        ],
      })
      .expect(200);
    expect(sentInterview.body.results[0].status).toBe('created');
    await api().put(`/sync/recordings/${b.recordingId}`).set(as(workerB)).set('Content-Type', 'audio/mp4').send(audio).expect(200);

    // A: a form of its own.
    formA = (await publishedForm(ownerA, projectA, 'A survey')).formId;
  });

  beforeEach(() => app.get(RateLimiter).clear());

  afterAll(async () => {
    await app?.close();
  });

  // Every project route, with B's ids filled in. [method, path inside a project, body?]
  const routes = (): [string, string, object?][] => [
    ['get', ''],
    ['patch', '', { name: 'Taken over' }],
    ['post', '/join-code'],
    ['delete', '/join-code'],
    ['get', '/members'],
    ['patch', `/members/${ownerB.id}`, { role: 'COLLECTOR' }],
    ['delete', `/members/${workerB.id}`],
    // Phase 9: leaving (acts on the caller only, but still only inside projects they belong to).
    ['post', '/leave'],
    // Phase 9c: a one-time password reset link for a field worker.
    ['post', `/members/${workerB.id}/reset-link`],
    ['get', '/forms'],
    ['post', '/forms', { title: 'Planted form' }],
    ['get', `/forms/${b.formId}`],
    ['put', `/forms/${b.formId}/versions/${b.draftVersion}`, { schemaJson: { questions: [{ id: 'x', type: 'short_text', label: 'Planted', required: false }] } }],
    ['post', `/forms/${b.formId}/versions`],
    ['post', `/forms/${b.formId}/versions/${b.draftVersion}/publish`],
    ['get', '/submissions'],
    ['get', `/submissions/${b.submissionId}`],
    ['get', `/submissions/export.csv?formId=${b.formId}`],
    ['post', `/forms/${b.formId}/exports`],
    ['get', '/exports'],
    ['get', `/exports/${b.exportId}`],
    ['get', `/exports/${b.exportId}/download`],
    ['post', `/forms/${b.formId}/analyses`, { questionId: 'notes' }],
    ['get', `/forms/${b.formId}/questions/notes/redaction-preview`],
    ['get', '/analyses'],
    ['get', `/analyses/${b.analysisId}`],
    ['get', '/participants'],
    ['get', `/participants/${b.participantId}`],
    ['get', `/recordings/${b.recordingId}/audio`],
    ['get', `/interviews/${b.interviewId}/recordings.zip`],
    ['put', `/interviews/${b.interviewId}/transcript`, { text: 'Planted transcript', baseUpdatedAt: null }],
    ['get', `/interviews/${b.interviewId}/transcript.txt`],
    // Phase 7b: themes of an interview question and of the whole project.
    ['get', `/forms/${b.guideFormId}/questions/story/theme-preview`],
    ['post', '/analyses/interview-question', { formId: b.guideFormId, questionId: 'story' }],
    ['get', '/theme-preview'],
    ['post', '/analyses/project'],
    // Phase 10: the project's AI switch and its record.
    ['get', '/ai'],
    ['put', '/ai', { enabled: false }],
    ['put', '/ai', { enabled: true, provider: 'openai', confirmed: true }],
    // Phase 11b: voiding, restoring and erasing a survey or an interview.
    ['post', `/submissions/${b.submissionId}/void`, { reason: 'Planted' }],
    ['post', `/submissions/${b.submissionId}/restore`],
    ['post', `/submissions/${b.submissionId}/erase`, { confirmCode: 'X', password: 'test-password-123' }],
    ['post', `/interviews/${b.interviewId}/void`, { reason: 'Planted' }],
    ['post', `/interviews/${b.interviewId}/restore`],
    ['post', `/interviews/${b.interviewId}/erase`, { confirmCode: 'X', password: 'test-password-123' }],
  ];

  describe("through B's own URL, every route answers 404 to A's people (as if B did not exist)", () => {
    it.each(['research lead', 'field worker'])("A's %s", async (who) => {
      const attacker = who === 'research lead' ? ownerA : workerA;
      const before = await snapshotB();
      for (const [method, path, body] of routes()) {
        const res = await api()[method as 'post'](`/projects/${projectB}${path}`).set(as(attacker)).send(body ?? {});
        expect(res.status, `${method.toUpperCase()} /projects/B${path}`).toBe(404);
        expect(JSON.stringify(res.body), `${method} ${path} leaked something`).not.toMatch(/B secret|B private|Project B/);
      }
      expect(await snapshotB()).toBe(before);
    });

    it('and an unknown project id looks exactly the same', async () => {
      const missing = await api().get(`/projects/${randomUUID()}/forms`).set(as(ownerA));
      const other = await api().get(`/projects/${projectB}/forms`).set(as(ownerA));
      expect([missing.status, other.status]).toEqual([404, 404]);
      expect(missing.body).toEqual(other.body);
    });
  });

  describe("through A's own URL with B's ids, nothing of B is found", () => {
    // These pass the guard (A's lead is a member of A), so the service's
    // project filter is what must stop them.
    const byId = (): [string, string, object?][] =>
      routes().filter(([, path]) =>
        [b.formId, b.submissionId, b.exportId, b.analysisId, b.participantId, b.recordingId, b.interviewId, b.guideFormId].some((id) =>
          path.includes(id),
        ),
      );

    it("A's research lead gets 404 for each of B's forms, versions, submissions, exports and analyses", async () => {
      expect(byId()).toHaveLength(24);
      const before = await snapshotB();
      for (const [method, path, body] of byId()) {
        const res = await api()[method as 'post'](`/projects/${projectA}${path}`).set(as(ownerA)).send(body ?? {});
        expect(res.status, `${method.toUpperCase()} /projects/A${path}`).toBe(404);
        expect(JSON.stringify(res.body)).not.toMatch(/B secret|B private/);
      }
      expect(await snapshotB()).toBe(before);
    });

    it("A's lists never contain B's things", async () => {
      const base = `/projects/${projectA}`;
      const forms = await api().get(`${base}/forms`).set(as(ownerA)).expect(200);
      expect(forms.body.map((f: { id: string }) => f.id)).toEqual([formA]);
      const subs = await api().get(`${base}/submissions`).set(as(ownerA)).expect(200);
      expect(subs.body.items).toEqual([]);
      // Filtering by B's ids can't widen the list either.
      for (const filter of [`formId=${b.formId}`, `formVersionId=${b.versionId}`, `enumeratorId=${workerB.id}`]) {
        const filtered = await api().get(`${base}/submissions?${filter}`).set(as(ownerA)).expect(200);
        expect(filtered.body.items, filter).toEqual([]);
      }
      const exportsList = await api().get(`${base}/exports?formId=${b.formId}`).set(as(ownerA)).expect(200);
      expect(exportsList.body).toEqual([]);
      const analysesList = await api().get(`${base}/analyses?formId=${b.formId}`).set(as(ownerA)).expect(200);
      expect(analysesList.body).toEqual([]);
    });

    it("A's field worker can't read B's submission through A's URL either", async () => {
      await api().get(`/projects/${projectA}/submissions/${b.submissionId}`).set(as(workerA)).expect(404);
    });
  });

  describe('projects and join codes', () => {
    it("A's people don't see B in their project list", async () => {
      for (const who of [ownerA, workerA]) {
        const res = await api().get('/projects').set(as(who)).expect(200);
        expect(res.body.map((p: { id: string }) => p.id)).toEqual([projectA]);
      }
    });

    it("B's join code is never shown to anyone but B's research leads", async () => {
      const lead = await api().get(`/projects/${projectB}`).set(as(ownerB)).expect(200);
      expect(lead.body.joinCode).toBe(b.joinCode);
      const worker = await api().get(`/projects/${projectB}`).set(as(workerB)).expect(200);
      expect(worker.body.joinCode).toBeNull();
      await api().get(`/projects/${projectB}`).set(as(ownerA)).expect(404);
    });

    it("A's code joins A, never B; a code of B joins B only (that is what codes are for)", async () => {
      const codeA = (await api().post(`/projects/${projectA}/join-code`).set(as(ownerA)).expect(200)).body.joinCode;
      const newcomer = await createAccount(app, 'Newcomer');
      const joined = await api().post('/projects/join').set(as(newcomer)).send({ code: codeA }).expect(200);
      expect(joined.body).toMatchObject({ id: projectA, role: 'COLLECTOR' });
      const mine = await api().get('/projects').set(as(newcomer)).expect(200);
      expect(mine.body.map((p: { id: string }) => p.id)).toEqual([projectA]);
    });
  });

  describe('sync', () => {
    it("downloads only the forms of the user's own projects", async () => {
      for (const who of [ownerA, workerA]) {
        const res = await api().get('/sync/forms').set(as(who)).expect(200);
        const projects = new Set(res.body.versions.map((v: { projectId: string }) => v.projectId));
        expect([...projects]).toEqual([projectA]);
        expect(res.body.projects.map((p: { id: string }) => p.id)).toEqual([projectA]);
        expect(JSON.stringify(res.body)).not.toMatch(/B secret/);
      }
    });

    it("an upload against a form version of B is refused, exactly like an unknown one, and nothing is stored", async () => {
      const before = await snapshotB();
      for (const who of [ownerA, workerA]) {
        const id = randomUUID();
        const res = await api()
          .post('/sync/submissions')
          .set(as(who))
          .send({
            submissions: [
              { id, formVersionId: b.versionId, answers: { size: 1 }, collectedAt: new Date().toISOString() },
              { id: randomUUID(), formVersionId: randomUUID(), answers: { size: 1 }, collectedAt: new Date().toISOString() },
            ],
          })
          .expect(200);
        expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(['rejected', 'rejected']);
        const [planted, unknown] = res.body.results as { errors: { code: string; message: string }[] }[];
        expect(planted!.errors.map((e) => e.code)).toEqual(['unknown_form_version']);
        expect(unknown!.errors.map((e) => e.code)).toEqual(['unknown_form_version']);
        expect(await prisma.submission.findUnique({ where: { id } })).toBeNull();
      }
      expect(await snapshotB()).toBe(before);
    });

    it("re-sending B's submission id as A's worker can't overwrite or reveal it", async () => {
      const res = await api()
        .post('/sync/submissions')
        .set(as(workerA))
        .send({ submissions: [{ id: b.submissionId, formVersionId: b.versionId, answers: { size: 9 }, collectedAt: new Date().toISOString() }] })
        .expect(200);
      expect(res.body.results[0].status).toBe('rejected');
      expect(JSON.stringify(res.body)).not.toMatch(/B private/);
      const stored = await prisma.submission.findUniqueOrThrow({ where: { id: b.submissionId } });
      expect(stored.answersJson).toEqual({ size: 4, notes: 'B private note' });
    });
  });

  describe('roles inside a project', () => {
    it("a field worker can't use any research-lead route of their own project (403)", async () => {
      const base = `/projects/${projectA}`;
      const leadOnly: [string, string, object?][] = [
        ['patch', '', { name: 'X' }],
        ['post', '/join-code'],
        ['delete', '/join-code'],
        ['get', '/members'],
        ['patch', `/members/${ownerA.id}`, { role: 'COLLECTOR' }],
        ['delete', `/members/${ownerA.id}`],
        ['get', '/forms'],
        ['post', '/forms', { title: 'X' }],
        ['get', `/forms/${formA}`],
        ['post', `/forms/${formA}/versions`],
        ['get', `/submissions/export.csv?formId=${formA}`],
        ['post', `/forms/${formA}/exports`],
        ['get', '/exports'],
        ['get', '/analyses'],
        ['get', `/forms/${formA}/questions/notes/redaction-preview`],
        ['post', `/forms/${formA}/analyses`, { questionId: 'notes' }],
        ['post', '/analyses/project'],
        ['put', '/ai', { enabled: false }],
        ['put', '/ai', { enabled: true, provider: 'openai', confirmed: true }],
        // Phase 11b (refused before anything is looked up, so any id will do).
        ['post', `/submissions/${randomUUID()}/void`, { reason: 'X' }],
        ['post', `/submissions/${randomUUID()}/restore`],
        ['post', `/submissions/${randomUUID()}/erase`, { confirmCode: 'X', password: 'test-password-123' }],
        ['post', `/interviews/${randomUUID()}/void`, { reason: 'X' }],
        ['post', `/interviews/${randomUUID()}/restore`],
        ['post', `/interviews/${randomUUID()}/erase`, { confirmCode: 'X', password: 'test-password-123' }],
      ];
      for (const [method, path, body] of leadOnly) {
        const res = await api()[method as 'post'](`${base}${path}`).set(as(workerA)).send(body ?? {});
        expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
      }
      // What a field worker may do: see the project, and their own submissions.
      await api().get(base).set(as(workerA)).expect(200);
      await api().get(`${base}/submissions`).set(as(workerA)).expect(200);
    });

    it('someone removed from a project loses access at once (same token)', async () => {
      const temp = await createAccount(app, 'Temporary');
      await addMember(app, projectA, temp.id, 'OWNER');
      await api().get(`/projects/${projectA}/forms`).set(as(temp)).expect(200);
      await api().delete(`/projects/${projectA}/members/${temp.id}`).set(as(ownerA)).expect(200);
      await api().get(`/projects/${projectA}/forms`).set(as(temp)).expect(404);
      const sync = await api().get('/sync/forms').set(as(temp)).expect(200);
      expect(sync.body.versions).toEqual([]);
    });

    it('a demoted research lead loses lead access at once', async () => {
      const temp = await createAccount(app, 'Demoted');
      await addMember(app, projectA, temp.id, 'OWNER');
      await api().patch(`/projects/${projectA}/members/${temp.id}`).set(as(ownerA)).send({ role: 'COLLECTOR' }).expect(200);
      await api().get(`/projects/${projectA}/forms`).set(as(temp)).expect(403);
    });

    it('the platform owner has no access to project data by being platform owner', async () => {
      const platform = await createAccount(app, 'Platform owner');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      const before = await snapshotB();
      for (const [method, path, body] of routes()) {
        const res = await api()[method as 'post'](`/projects/${projectB}${path}`).set(as(platform)).send(body ?? {});
        expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
        expect(JSON.stringify(res.body), `${method} ${path} leaked something`).not.toMatch(/B secret|B private|Project B/);
      }
      expect(await snapshotB()).toBe(before);
    });

    // Phase 9g: nor through the platform owner's own pages (accounts, reset
    // records, their project list, sync): no forms, participants, submissions,
    // interviews, transcripts or recordings of a project they are not in, and
    // not even its name.
    it("the platform owner's own routes show nothing of a project they are not in", async () => {
      const platform = await createAccount(app, 'Platform owner (own routes)');
      await prisma.user.update({ where: { id: platform.id }, data: { isPlatformOwner: true } });
      // A reset record that names project B (a research lead's link for B's field worker).
      await api().post(`/projects/${projectB}/members/${workerB.id}/reset-link`).set(as(ownerB)).expect(201);
      const own = await api().get('/me/password-resets').set(as(workerB)).expect(200);
      expect(JSON.stringify(own.body)).toContain('Project B');

      const reads = [
        '/users',
        `/users/${workerB.id}/password-resets`,
        `/users/${ownerB.id}/password-resets`,
        '/me',
        '/me/preferences',
        '/me/email-change',
        '/me/email-change/history',
        '/admin/ai',
        '/me/password-resets',
        '/projects',
        '/sync/forms',
      ];
      const bIds = () => [projectB, b.formId, b.versionId, b.submissionId, b.participantId, b.interviewId, b.recordingId, b.exportId, b.analysisId, b.guideFormId];
      for (const path of reads) {
        const res = await api().get(path).set(as(platform));
        expect(res.status, path).toBe(200);
        const text = JSON.stringify(res.body);
        expect(text, `${path} leaked something`).not.toMatch(/B secret|B private|Project B/);
        for (const id of bIds()) expect(text, `${path} leaked an id of B`).not.toContain(id);
      }
      // Nor who leads B's field worker (Phase 9g review): the record says "a research lead".
      const record = await api().get(`/users/${workerB.id}/password-resets`).set(as(platform)).expect(200);
      expect(record.body[0]).toEqual(expect.objectContaining({ method: 'LEAD_LINK', actor: null, byResearchLead: true, projectName: null }));
      expect(JSON.stringify(record.body)).not.toContain(ownerB.id);
    });
  });
});
