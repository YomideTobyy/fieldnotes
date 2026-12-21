import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { deleteErasedFiles, markAnalysesOutdated, prepareProjectInput } from '@fieldnotes/db';
import { analysisResultSchema, participantDetailSchema, surveyReference, type FormDefinition } from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { JobQueues } from '../src/queues/job-queues.js';
import { ERASES_PER_HOUR, RemovalService } from '../src/removal/removal.service.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';

// Phase 11b: research leads void (hide, restorable) or erase (delete for
// good) a survey or interview. The append-only rules still refuse everything
// else; voided items show up nowhere; erased ones leave only a tombstone, and
// a phone sending one again is told to drop it.

const PASSWORD = 'test-password-123'; // createAccount's
const survey: FormDefinition = {
  questions: [
    { id: 'age', type: 'number', label: 'Age', required: true },
    { id: 'work', type: 'long_text', label: 'Type of work', required: false },
  ],
};
const guide: FormDefinition = { questions: [{ id: 'arrival', type: 'long_text', label: 'How did you come here?', required: false }] };
const audio = (text: string) => Buffer.from(`fake-audio:${text}`);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('voiding and erasing (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let recordingsDir: string;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });

  let lead: TestAccount;
  let worker: TestAccount; // prefix RM
  let otherLead: TestAccount; // a lead of another project
  let owner: TestAccount; // the platform owner, in no project
  let projectId: string;
  let surveyForm: { formId: string; versionId: string };
  let guideForm: { formId: string; versionId: string };
  let participantCounter = 0;

  async function published(title: string, definition: FormDefinition, kind = 'SURVEY') {
    const base = `/projects/${projectId}`;
    const form = await api().post(`${base}/forms`).set(as(lead)).send({ title, kind }).expect(201);
    await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(lead)).send({ schemaJson: definition }).expect(200);
    const version = await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(lead)).expect(200);
    return { formId: form.body.id as string, versionId: version.body.id as string };
  }

  /** A new participant of the worker's (RM-0NN), with consent. */
  async function participant(): Promise<{ id: string; code: string }> {
    participantCounter += 1;
    const item = {
      id: randomUUID(),
      projectId,
      code: `RM-${String(participantCounter).padStart(3, '0')}`,
      consentDate: '2026-12-01',
      recordingConsent: true,
      consentNote: null,
      createdAt: new Date().toISOString(),
    };
    const res = await api().post('/sync/participants').set(as(worker)).send({ participants: [item] }).expect(200);
    expect(res.body.results[0].status).toBe('created');
    return { id: item.id, code: item.code };
  }

  /** A survey sent by the worker (for a participant, or none). */
  async function sendSurvey(participantId: string | null, work = 'Selling vegetables at the market') {
    const item = {
      id: randomUUID(),
      formVersionId: surveyForm.versionId,
      answers: { age: 34, work },
      collectedAt: '2026-12-02T10:00:00.000Z',
      ...(participantId ? { participantId } : {}),
    };
    const res = await api().post('/sync/submissions').set(as(worker)).send({ submissions: [item] }).expect(200);
    expect(res.body.results[0].status).toBe('created');
    return item;
  }

  /** An interview with one recording, file uploaded, and a transcript. */
  async function sendInterview(participantId: string, notes = 'Came by bus') {
    const file = audio(randomUUID());
    const recording = { id: randomUUID(), entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 60_000, byteSize: file.length, sha256: sha(file) };
    const item = {
      id: randomUUID(),
      participantId,
      formVersionId: guideForm.versionId,
      startedAt: '2026-12-02T11:00:00.000Z',
      endedAt: '2026-12-02T11:30:00.000Z',
      entries: [{ key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes }],
      recordings: [recording],
    };
    const res = await api().post('/sync/interviews').set(as(worker)).send({ interviews: [item] }).expect(200);
    expect(res.body.results[0].status).toBe('created');
    await api().put(`/sync/recordings/${recording.id}`).set(as(worker)).set('Content-Type', 'audio/mp4').send(file).expect(200);
    await api()
      .put(`/projects/${projectId}/interviews/${item.id}/transcript`)
      .set(as(lead))
      .send({ text: `Transcript: ${notes}`, baseUpdatedAt: null })
      .expect(200);
    return { item, recording, file };
  }

  const path = (kind: 'submissions' | 'interviews', id: string, action: string) => `/projects/${projectId}/${kind}/${id}/${action}`;
  const detail = async (who: TestAccount, id: string) =>
    participantDetailSchema.parse((await api().get(`/projects/${projectId}/participants/${id}`).set(as(who)).expect(200)).body);

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    recordingsDir = app.get(ConfigService).get<string>('RECORDINGS_DIR')!;
    lead = await createAccount(app, 'Lead');
    worker = await createAccount(app, 'Remi Mensah');
    otherLead = await createAccount(app, 'Other lead');
    owner = await createAccount(app, 'Platform owner');
    await prisma.user.update({ where: { id: owner.id }, data: { isPlatformOwner: true } });
    projectId = await createProject(app, lead, 'Removal study');
    await addMember(app, projectId, worker.id, 'COLLECTOR');
    await prisma.projectMember.update({ where: { projectId_userId: { projectId, userId: worker.id } }, data: { participantPrefix: 'RM' } });
    await createProject(app, otherLead, 'Another study');
    surveyForm = await published('Household survey', survey);
    guideForm = await published('Life story guide', guide, 'INTERVIEW_GUIDE');
  });
  beforeEach(() => app.get(RateLimiter).clear());
  afterAll(async () => {
    await app?.close();
  });

  describe('the database rules', () => {
    it('allow changing the three void columns, and nothing else', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const { item } = await sendInterview(p.id);
      const voided = { voidedAt: new Date(), voidedById: lead.id, voidReason: 'test data' };
      // Void and restore: allowed.
      await prisma.submission.update({ where: { id: s.id }, data: voided });
      await prisma.submission.update({ where: { id: s.id }, data: { voidedAt: null, voidedById: null, voidReason: null } });
      await prisma.interview.update({ where: { id: item.id }, data: voided });
      await prisma.interview.update({ where: { id: item.id }, data: { voidedAt: null, voidedById: null, voidReason: null } });
      // Anything else: refused, also together with a void.
      await expect(prisma.submission.update({ where: { id: s.id }, data: { answersJson: { age: 99 } } })).rejects.toThrow(/append-only/);
      await expect(prisma.submission.update({ where: { id: s.id }, data: { ...voided, answersJson: { age: 99 } } })).rejects.toThrow(/append-only/);
      await expect(prisma.interview.update({ where: { id: item.id }, data: { entriesJson: [] } })).rejects.toThrow(/append-only/);
      await expect(prisma.interview.update({ where: { id: item.id }, data: { endedAt: new Date() } })).rejects.toThrow(/append-only/);
      // A void can't be rewritten (another reason, someone else, another time).
      await prisma.submission.update({ where: { id: s.id }, data: voided });
      await expect(prisma.submission.update({ where: { id: s.id }, data: { voidReason: 'something else' } })).rejects.toThrow(/append-only/);
      await expect(prisma.submission.update({ where: { id: s.id }, data: { voidedById: worker.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.submission.update({ where: { id: s.id }, data: { voidedAt: new Date('2020-01-01') } })).rejects.toThrow(/append-only/);
      // An update that changes nothing is still fine.
      await prisma.submission.update({ where: { id: s.id }, data: { voidReason: voided.voidReason } });
      await prisma.submission.update({ where: { id: s.id }, data: { voidedAt: null, voidedById: null, voidReason: null } });
      await prisma.interview.update({ where: { id: item.id }, data: { voidedAt: null } });
      // Half a void (no reason) breaks the CHECK.
      await expect(prisma.submission.update({ where: { id: s.id }, data: { voidedAt: new Date(), voidedById: lead.id } })).rejects.toThrow();
      await expect(prisma.submission.update({ where: { id: s.id }, data: { ...voided, voidReason: 'x'.repeat(201) } })).rejects.toThrow();
    });

    it('still refuse every delete by ordinary code', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const { item, recording } = await sendInterview(p.id);
      await expect(prisma.submission.delete({ where: { id: s.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.interview.deleteMany({ where: { id: item.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.recording.delete({ where: { id: recording.id } })).rejects.toThrow(/cannot be deleted/);
      await expect(prisma.$executeRaw`DELETE FROM "Submission" WHERE "id" = ${s.id}::uuid`).rejects.toThrow(/append-only/);
      // The erase setting names ONE item: it doesn't open the door for another.
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('fieldnotes.erasing', ${randomUUID()}, true)`;
          await tx.$executeRaw`DELETE FROM "Submission" WHERE "id" = ${s.id}::uuid`;
        }),
      ).rejects.toThrow(/append-only/);
      // Not even the item's own id without its tombstone: no delete leaves no trace.
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('fieldnotes.erasing', ${s.id}, true)`;
          await tx.$executeRaw`DELETE FROM "Submission" WHERE "id" = ${s.id}::uuid`;
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('fieldnotes.erasing', ${item.id}, true)`;
          await tx.$executeRaw`DELETE FROM "Recording" WHERE "interviewId" = ${item.id}::uuid`;
        }),
      ).rejects.toThrow(/cannot be deleted/);
      // TRUNCATE skips row triggers: it is refused on its own.
      for (const table of ['Submission', 'Interview', 'Recording', 'ErasedItem', 'RemovalRecord']) {
        await expect(prisma.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`), table).rejects.toThrow(/TRUNCATE is not allowed/);
      }
      // And it ends with its transaction.
      await expect(prisma.$executeRaw`DELETE FROM "Submission" WHERE "id" = ${s.id}::uuid`).rejects.toThrow(/append-only/);
      expect(await prisma.submission.count({ where: { id: s.id } })).toBe(1);
      expect(await prisma.interview.count({ where: { id: item.id } })).toBe(1);
    });

    it('keep tombstones and records as they are, and never store an erased id again', async () => {
      const id = randomUUID();
      const tomb = await prisma.erasedItem.create({ data: { projectId, kind: 'SURVEY', itemId: id, collectorId: worker.id, erasedById: lead.id } });
      await expect(prisma.erasedItem.delete({ where: { id: tomb.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.erasedItem.update({ where: { id: tomb.id }, data: { erasedAt: new Date() } })).rejects.toThrow(/append-only/);
      const record = await prisma.removalRecord.create({ data: { projectId, action: 'VOIDED', kind: 'SURVEY', itemId: id, reason: 'x', actorId: lead.id } });
      await expect(prisma.removalRecord.update({ where: { id: record.id }, data: { reason: 'y' } })).rejects.toThrow(/append-only/);
      await expect(
        prisma.submission.create({
          data: { id, formVersionId: surveyForm.versionId, enumeratorId: worker.id, answersJson: { age: 1 }, collectedAt: new Date() },
        }),
      ).rejects.toThrow(/was erased/);
      // An erased survey's id says nothing about interviews (ids come from phones).
      const p = await participant();
      await prisma.interview.create({
        data: { id, participantId: p.id, formVersionId: guideForm.versionId, interviewerId: worker.id, startedAt: new Date(), endedAt: new Date(), entriesJson: [] },
      });
      // A file name is a recording id, never a path.
      await expect(prisma.fileToDelete.create({ data: { name: '../../etc/passwd' } })).rejects.toThrow();
      // A recording id whose file is still waiting to be deleted can't be used again.
      const waiting = randomUUID();
      await prisma.fileToDelete.create({ data: { name: waiting } });
      await expect(
        prisma.recording.create({ data: { id: waiting, interviewId: id, entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 1, byteSize: 1, sha256: 'a'.repeat(64) } }),
      ).rejects.toThrow(/cannot be used again/);
      await prisma.fileToDelete.delete({ where: { name: waiting } });
    });
  });

  describe('who may void, restore and erase', () => {
    it('only the research leads of that project', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const { item } = await sendInterview(p.id);
      for (const [kind, id] of [['submissions', s.id], ['interviews', item.id]] as const) {
        // A field worker of the project: 403. Anyone outside it (another
        // project's lead, the platform owner): 404, as for every project route.
        await api().post(path(kind, id, 'void')).set(as(worker)).send({ reason: 'mine' }).expect(403);
        // Turned away at the door (the route's guard), before the request is even read.
        await api().post(path(kind, id, 'void')).set(as(worker)).send({ reason: '' }).expect(403);
        await api().post(path(kind, id, 'erase')).set(as(worker)).send({ confirmCode: p.code, password: PASSWORD }).expect(403);
        for (const outsider of [otherLead, owner]) {
          await api().post(path(kind, id, 'void')).set(as(outsider)).send({ reason: 'x' }).expect(404);
          await api().post(path(kind, id, 'restore')).set(as(outsider)).expect(404);
          await api().post(path(kind, id, 'erase')).set(as(outsider)).send({ confirmCode: p.code, password: PASSWORD }).expect(404);
        }
        await api().post(path(kind, id, 'void')).send({ reason: 'x' }).expect(401);
        await api().post(path(kind, id, 'restore')).set(as(worker)).expect(403);
      }
      // Nothing changed.
      expect((await prisma.submission.findUniqueOrThrow({ where: { id: s.id } })).voidedAt).toBeNull();
      expect((await prisma.interview.findUniqueOrThrow({ where: { id: item.id } })).voidedAt).toBeNull();
    });

    it('checked again inside the change: a lead made a field worker (or removed) meanwhile can do nothing', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const removal = app.get(RemovalService);
      // What the guard saw at the start of the request; the account is not (or no longer) a lead.
      const stale = (userId: string) => ({ projectId, userId, role: 'OWNER' as const });
      await expect(removal.void(stale(worker.id), 'SURVEY', s.id, 'x')).rejects.toMatchObject({ status: 403 });
      await expect(removal.restore(stale(otherLead.id), 'SURVEY', s.id)).rejects.toMatchObject({ status: 404 });
      await expect(removal.erase(stale(worker.id), 'SURVEY', s.id, { confirmCode: p.code, password: PASSWORD })).rejects.toMatchObject({ status: 403 });
      expect((await prisma.submission.findUniqueOrThrow({ where: { id: s.id } })).voidedAt).toBeNull();
    });

    it("a lead's own project only: another project's survey looks like no survey", async () => {
      const otherProject = await createProject(app, otherLead, 'Third study');
      const p = await participant();
      const s = await sendSurvey(p.id);
      await api().post(`/projects/${otherProject}/submissions/${s.id}/void`).set(as(otherLead)).send({ reason: 'x' }).expect(404);
      await api()
        .post(`/projects/${otherProject}/submissions/${s.id}/erase`)
        .set(as(otherLead))
        .send({ confirmCode: p.code, password: PASSWORD })
        .expect(404);
    });
  });

  describe('void', () => {
    it('needs a short one-line reason', async () => {
      const s = await sendSurvey(null);
      for (const reason of ['', '   ', 'x'.repeat(201), 'two\nlines']) {
        await api().post(path('submissions', s.id, 'void')).set(as(lead)).send({ reason }).expect(400);
      }
      await api().post(path('submissions', s.id, 'void')).set(as(lead)).send({}).expect(400);
      await api().post(path('submissions', s.id, 'void')).set(as(lead)).send({ reason: 'ok', extra: 1 }).expect(400);
    });

    it('hides a survey and an interview everywhere; restore brings them back', async () => {
      const p = await participant();
      const kept = await sendSurvey(p.id, 'Kept survey');
      const s = await sendSurvey(p.id, 'Voided survey');
      const keptInterview = await sendInterview(p.id, 'Kept notes');
      const { item, recording } = await sendInterview(p.id, 'Voided notes');
      const base = `/projects/${projectId}`;

      const res = await api().post(path('submissions', s.id, 'void')).set(as(lead)).send({ reason: '<b>sent twice</b>' }).expect(200);
      expect(res.body).toEqual({ kind: 'SURVEY', id: s.id, action: 'VOIDED' });
      await api().post(path('interviews', item.id, 'void')).set(as(lead)).send({ reason: 'test data' }).expect(200);
      await api().post(path('interviews', item.id, 'void')).set(as(lead)).send({ reason: 'again' }).expect(409);

      // The participant page: gone from the lists and counts; leads see them under "Voided".
      const seen = await detail(lead, p.id);
      expect(seen.surveys.map((x) => x.id)).toEqual([kept.id]);
      expect(seen.interviews.map((x) => x.id)).toEqual([keptInterview.item.id]);
      expect(seen.surveyCount).toBe(1);
      expect(seen.interviewCount).toBe(1);
      expect(seen.voided.map((v) => [v.kind, v.id, v.reason, v.voidedBy.name]).sort()).toEqual(
        [
          ['INTERVIEW', item.id, 'test data', 'Lead'],
          ['SURVEY', s.id, '<b>sent twice</b>', 'Lead'],
        ].sort(),
      );
      // The reason is stored as typed (plain text): the dashboard shows it escaped.
      expect((await detail(worker, p.id)).voided).toEqual([]);
      const list = await api().get(`${base}/participants`).set(as(lead)).expect(200);
      const row = list.body.find((x: { id: string }) => x.id === p.id);
      expect([row.surveyCount, row.interviewCount]).toEqual([1, 1]);

      // Survey lists, the survey itself, CSV export.
      const page = await api().get(`${base}/submissions?formId=${surveyForm.formId}&limit=100`).set(as(lead)).expect(200);
      expect(page.body.items.map((x: { id: string }) => x.id)).not.toContain(s.id);
      await api().get(`${base}/submissions/${s.id}`).set(as(lead)).expect(404);
      await api().get(`${base}/submissions/${s.id}`).set(as(worker)).expect(404);
      const csv = await api().get(`${base}/submissions/export.csv?formId=${surveyForm.formId}`).set(as(lead)).expect(200);
      expect(csv.text).toContain(kept.id);
      expect(csv.text).not.toContain(s.id);
      // The interview's audio, zip and transcript.
      await api().get(`${base}/recordings/${recording.id}/audio`).set(as(lead)).expect(404);
      await api().get(`${base}/interviews/${item.id}/recordings.zip`).set(as(lead)).expect(404);
      await api().get(`${base}/interviews/${item.id}/transcript.txt`).set(as(lead)).expect(404);
      await api().put(`${base}/interviews/${item.id}/transcript`).set(as(lead)).send({ text: 'x', baseUpdatedAt: null }).expect(404);
      // AI themes read neither.
      const input = await prepareProjectInput(prisma, projectId);
      const material = input.documents.map((d) => d.original).join('\n');
      expect(material).toContain('Kept survey');
      expect(material).toContain('Kept notes');
      expect(material).not.toContain('Voided survey');
      expect(material).not.toContain('Voided notes');
      // The audio file stays on disk.
      expect(existsSync(join(recordingsDir, recording.id))).toBe(true);
      // The phone that sent them is told (ids only).
      const removed = await api().get('/sync/removed').set(as(worker)).expect(200);
      expect(removed.body.voided).toEqual(expect.arrayContaining([s.id, item.id]));
      expect((await api().get('/sync/removed').set(as(otherLead)).expect(200)).body.voided).not.toContain(s.id);
      // Sending them again is still a harmless repeat.
      const again = await api()
        .post('/sync/submissions')
        .set(as(worker))
        .send({ submissions: [s] })
        .expect(200);
      expect(again.body.results[0].status).toBe('duplicate');

      // Restore.
      await api().post(path('submissions', s.id, 'restore')).set(as(lead)).expect(200);
      await api().post(path('interviews', item.id, 'restore')).set(as(lead)).expect(200);
      await api().post(path('interviews', item.id, 'restore')).set(as(lead)).expect(409);
      const back = await detail(lead, p.id);
      expect(back.surveys).toHaveLength(2);
      expect(back.interviews).toHaveLength(2);
      expect(back.voided).toEqual([]);
      await api().get(`${base}/recordings/${recording.id}/audio`).set(as(lead)).expect(200);
      // Recorded, without content.
      const records = await prisma.removalRecord.findMany({ where: { itemId: { in: [s.id, item.id] } }, orderBy: { createdAt: 'asc' } });
      expect(records.map((r) => [r.action, r.participantCode, r.actorId])).toEqual([
        ['VOIDED', p.code, lead.id],
        ['VOIDED', p.code, lead.id],
        ['RESTORED', p.code, lead.id],
        ['RESTORED', p.code, lead.id],
      ]);
    });
  });

  describe('erase', () => {
    it('needs the participant code and the password', async () => {
      const p = await participant();
      const { item } = await sendInterview(p.id);
      const wrongCode = await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: 'RM-999', password: PASSWORD }).expect(400);
      expect(wrongCode.body.issues[0]).toMatchObject({ path: 'confirmCode', message: expect.stringContaining(p.code) });
      const wrongPassword = await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: 'nope' }).expect(400);
      expect(wrongPassword.body.issues[0].path).toBe('password');
      await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: p.code }).expect(400);
      expect(await prisma.interview.count({ where: { id: item.id } })).toBe(1);
    });

    it('deletes one interview with its audio and transcript, and nothing else', async () => {
      const p = await participant();
      const other = await sendInterview(p.id, 'The other interview');
      const s = await sendSurvey(p.id);
      const { item, recording } = await sendInterview(p.id, 'Withdrawn');
      expect(existsSync(join(recordingsDir, recording.id))).toBe(true);

      // Typed in any case, with spaces around.
      const res = await api()
        .post(path('interviews', item.id, 'erase'))
        .set(as(lead))
        .send({ confirmCode: ` ${p.code.toLowerCase()} `, password: PASSWORD })
        .expect(200);
      expect(res.body).toEqual({ kind: 'INTERVIEW', id: item.id, action: 'ERASED' });

      expect(await prisma.interview.count({ where: { id: item.id } })).toBe(0);
      expect(await prisma.recording.count({ where: { interviewId: item.id } })).toBe(0);
      expect(await prisma.transcript.count({ where: { interviewId: item.id } })).toBe(0);
      expect(existsSync(join(recordingsDir, recording.id))).toBe(false);
      expect(await prisma.fileToDelete.count({ where: { name: recording.id } })).toBe(0);
      // The rest of the participant is untouched: their other interview (file
      // and transcript too) and their survey.
      expect(await prisma.interview.count({ where: { id: other.item.id } })).toBe(1);
      expect(await prisma.transcript.count({ where: { interviewId: other.item.id } })).toBe(1);
      expect(existsSync(join(recordingsDir, other.recording.id))).toBe(true);
      expect(await prisma.submission.count({ where: { id: s.id } })).toBe(1);
      const seen = await detail(lead, p.id);
      expect(seen.interviews.map((i) => i.id)).toEqual([other.item.id]);

      // The tombstone holds no content: just which id, where, when, by whom.
      const tomb = await prisma.erasedItem.findUniqueOrThrow({ where: { kind_itemId: { kind: 'INTERVIEW', itemId: item.id } } });
      expect(Object.keys(tomb).sort()).toEqual(['collectorId', 'erasedAt', 'erasedById', 'id', 'itemId', 'kind', 'projectId']);
      expect(tomb).toMatchObject({ projectId, kind: 'INTERVIEW', collectorId: worker.id, erasedById: lead.id });
      const record = await prisma.removalRecord.findFirstOrThrow({ where: { itemId: item.id } });
      expect(record).toMatchObject({ action: 'ERASED', kind: 'INTERVIEW', participantCode: p.code, reason: null, actorId: lead.id });

      // Erasing it again: nothing there.
      await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: PASSWORD }).expect(404);
    });

    it('a phone that sends it again is told to drop it, and learns about it on its own', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const anonymous = await sendSurvey(null);
      const { item, recording, file } = await sendInterview(p.id);
      await api().post(path('submissions', s.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: PASSWORD }).expect(200);
      // A survey without a participant: its reference instead of a code.
      await api()
        .post(path('submissions', anonymous.id, 'erase'))
        .set(as(lead))
        .send({ confirmCode: surveyReference(anonymous.id), password: PASSWORD })
        .expect(200);
      await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: PASSWORD }).expect(200);

      const surveys = await api().post('/sync/submissions').set(as(worker)).send({ submissions: [s, anonymous] }).expect(200);
      expect(surveys.body.results.map((r: { status: string; errors: { code: string }[] }) => [r.status, r.errors[0]?.code])).toEqual([
        ['rejected', 'erased'],
        ['rejected', 'erased'],
      ]);
      const interviews = await api().post('/sync/interviews').set(as(worker)).send({ interviews: [item] }).expect(200);
      expect(interviews.body.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'erased' }] });
      await api().put(`/sync/recordings/${recording.id}`).set(as(worker)).set('Content-Type', 'audio/mp4').send(file).expect(404);
      expect(existsSync(join(recordingsDir, recording.id))).toBe(false);

      const removed = await api().get('/sync/removed').set(as(worker)).expect(200);
      expect(removed.body.erased).toEqual(expect.arrayContaining([s.id, anonymous.id, item.id]));
      // Only the one who collected them is told: not someone outside the
      // project, nor another field worker of it.
      expect((await api().get('/sync/removed').set(as(otherLead)).expect(200)).body.erased).not.toContain(item.id);
      const colleague = await createAccount(app, 'Colleague');
      await addMember(app, projectId, colleague.id, 'COLLECTOR');
      expect((await api().get('/sync/removed').set(as(colleague)).expect(200)).body.erased).toEqual([]);

      // Someone of another project sending the same ids learns nothing about
      // the erase: just "id in use", what any stored id gets.
      const otherProject = await createProject(app, otherLead, 'Outsider study');
      const publish = async (title: string, kind: 'SURVEY' | 'INTERVIEW_GUIDE', schemaJson: FormDefinition) => {
        const base = `/projects/${otherProject}`;
        const form = await api().post(`${base}/forms`).set(as(otherLead)).send({ title, kind }).expect(201);
        await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(otherLead)).send({ schemaJson }).expect(200);
        return (await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(otherLead)).expect(200)).body.id as string;
      };
      const outsiderVersion = await publish('Survey', 'SURVEY', survey);
      const probe = await api()
        .post('/sync/submissions')
        .set(as(otherLead))
        .send({ submissions: [{ ...anonymous, formVersionId: outsiderVersion }] })
        .expect(200);
      expect(probe.body.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'id_conflict' }] });
      // The same for an interview (with a guide and a participant of their own project).
      const outsiderGuide = await publish('Guide', 'INTERVIEW_GUIDE', guide);
      const forms = await api().get('/sync/forms').set(as(otherLead)).expect(200);
      const prefix = forms.body.projects.find((x: { id: string }) => x.id === otherProject).participantPrefix as string;
      const theirs = { id: randomUUID(), projectId: otherProject, code: `${prefix}-001`, consentDate: '2026-12-01', recordingConsent: true, consentNote: null, createdAt: new Date().toISOString() };
      await api().post('/sync/participants').set(as(otherLead)).send({ participants: [theirs] }).expect(200);
      const interviewProbe = await api()
        .post('/sync/interviews')
        .set(as(otherLead))
        .send({ interviews: [{ ...item, participantId: theirs.id, formVersionId: outsiderGuide, recordings: [] }] })
        .expect(200);
      expect(interviewProbe.body.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'id_conflict' }] });

      // A recording id of the erased interview, sent again in a new one while
      // its file is still listed for deletion: refused.
      await prisma.fileToDelete.create({ data: { name: recording.id } });
      const reuse = await api()
        .post('/sync/interviews')
        .set(as(worker))
        .send({ interviews: [{ ...item, id: randomUUID() }] })
        .expect(200);
      expect(reuse.body.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'id_conflict' }] });
      await prisma.fileToDelete.delete({ where: { name: recording.id } });
    });

    it("a file that can't be deleted stays listed, and the worker's job is queued", async () => {
      const p = await participant();
      const { item, recording } = await sendInterview(p.id);
      // Something that can't be removed with a plain delete: a folder in its place.
      const place = join(recordingsDir, recording.id);
      rmSync(place);
      mkdirSync(join(place, 'stuck'), { recursive: true });
      const queued: string[] = [];
      const jobs = app.get(JobQueues);
      const original = jobs.addDeleteFiles.bind(jobs);
      jobs.addDeleteFiles = async () => {
        queued.push('delete-files');
      };
      try {
        await api().post(path('interviews', item.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: PASSWORD }).expect(200);
      } finally {
        jobs.addDeleteFiles = original;
      }
      expect(queued).toEqual(['delete-files']);
      expect(await prisma.interview.count({ where: { id: item.id } })).toBe(0);
      const left = await prisma.fileToDelete.findUniqueOrThrow({ where: { name: recording.id } });
      expect(left.attempts).toBe(1);
      expect(left.lastError).toBeTruthy();
      // Once it can be deleted, the next run does it (what the worker's job calls).
      rmSync(place, { recursive: true });
      mkdirSync(recordingsDir, { recursive: true });
      expect(await deleteErasedFiles(prisma, recordingsDir)).toEqual({ deleted: 1, left: 0 });
    });

    it('is limited per research lead', async () => {
      const s = await sendSurvey(null);
      for (let i = 0; i < ERASES_PER_HOUR; i += 1) {
        await api().post(path('submissions', s.id, 'erase')).set(as(lead)).send({ confirmCode: 'WRONG', password: 'wrong' }).expect(400);
      }
      await api().post(path('submissions', s.id, 'erase')).set(as(lead)).send({ confirmCode: 'WRONG', password: 'wrong' }).expect(429);
    });
  });

  describe('AI themes', () => {
    async function finishedAnalysis(themes: object[]) {
      return prisma.analysis.create({
        data: {
          projectId,
          scope: 'PROJECT',
          target: 'project',
          questionLabel: 'Everything in the project',
          requestedById: lead.id,
          status: 'SUCCEEDED',
          finishedAt: new Date(),
          snapshotAt: new Date(),
          redactions: { email: 0, url: 0, phone: 0, idNumber: 0, name: 0 },
          model: 'gpt-test',
          answersAvailable: 2,
          answersAnalysed: 2,
          documentsShortened: 0,
          resultJson: analysisResultSchema.parse({ summary: 'S', themes }),
        },
      });
    }

    it('are marked out of date; quotes that may come from an erased item are removed', async () => {
      const p = await participant();
      const someoneElse = await participant();
      const s = await sendSurvey(p.id);
      const kept = await sendSurvey(someoneElse.id);
      const theme = (title: string, participantIds: string[], quotes: string[]) => ({
        title,
        description: 'D',
        answerCount: 1,
        submissionIds: [],
        participantIds,
        quotes,
      });
      const analysis = await finishedAnalysis([theme('Markets', [p.id], ['I sell at dawn']), theme('Transport', [someoneElse.id], ['The bus is late'])]);

      // Voiding: out of date, quotes kept (nothing is gone).
      await api().post(path('submissions', kept.id, 'void')).set(as(lead)).send({ reason: 'duplicate' }).expect(200);
      let now = await api().get(`/projects/${projectId}/analyses/${analysis.id}`).set(as(lead)).expect(200);
      expect(now.body.outdatedAt).not.toBeNull();
      expect(now.body.quotesRemoved).toBe(false);
      expect(now.body.result.themes.map((t: { quotes: string[] }) => t.quotes)).toEqual([['I sell at dawn'], ['The bus is late']]);

      // Erasing: the quotes of the themes that list that participant go.
      await api().post(path('submissions', s.id, 'erase')).set(as(lead)).send({ confirmCode: p.code, password: PASSWORD }).expect(200);
      now = await api().get(`/projects/${projectId}/analyses/${analysis.id}`).set(as(lead)).expect(200);
      expect(now.body.quotesRemoved).toBe(true);
      expect(now.body.result.themes.map((t: { quotes: string[] }) => t.quotes)).toEqual([[], ['The bus is late']]);

      // Only analyses that could have read it: one whose snapshot is older than the item is left alone.
      const later = await finishedAnalysis([theme('Later', [someoneElse.id], ['Q'])]);
      await prisma.analysis.update({ where: { id: later.id }, data: { snapshotAt: new Date(Date.now() - 365 * 24 * 3600_000) } });
      await api().post(path('submissions', kept.id, 'restore')).set(as(lead)).expect(200);
      expect((await prisma.analysis.findUniqueOrThrow({ where: { id: later.id } })).outdatedAt).toBeNull();
    });

    it('an analysis waiting to start can only start once a void or erase has finished', async () => {
      const p = await participant();
      const s = await sendSurvey(p.id);
      const waiting = await prisma.analysis.create({
        data: { projectId, scope: 'PROJECT', target: 'project', questionLabel: 'Everything in the project', requestedById: lead.id },
      });
      await prisma.$transaction(async (tx) => {
        // In the middle of a void: the worker can't set it running (and take its snapshot) yet.
        await markAnalysesOutdated(tx, { projectId, kind: 'SURVEY', id: s.id, formId: surveyForm.formId, participantId: p.id, receivedAt: new Date() }, false);
        await expect(
          prisma.$transaction(async (worker) => {
            await worker.$executeRaw`SET LOCAL lock_timeout = '300ms'`;
            await worker.analysis.updateMany({ where: { id: waiting.id, status: 'QUEUED' }, data: { status: 'RUNNING' } });
          }),
        ).rejects.toThrow(/lock/);
      });
      expect((await prisma.analysis.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe('QUEUED');
    });
  });
});
