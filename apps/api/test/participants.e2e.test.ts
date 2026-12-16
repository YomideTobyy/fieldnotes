import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  participantDetailSchema,
  participantSummarySchema,
  syncFormsResponseSchema,
  type FormDefinition,
} from '@fieldnotes/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { RateLimiter } from '../src/auth/rate-limiter.service.js';
import { ParticipantsService } from '../src/participants/participants.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addMember, createAccount, createProject, startApp, type TestAccount } from './helpers.js';
import { readZip } from './read-zip.js';

// Phase 6: participants (with consent), surveys for a participant, interview
// guides, recorded interviews and their audio, and that none of it crosses
// project lines.

const survey: FormDefinition = {
  questions: [
    { id: 'age', type: 'number', label: 'Age', required: true },
    { id: 'work', type: 'short_text', label: 'Type of work', required: false },
  ],
};
const guide: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'How did you come to Cape Town?', required: false },
    { id: 'first_job', type: 'long_text', label: 'How did you find your first job here?', required: false },
  ],
};

const audio = (text: string) => Buffer.from(`fake-audio:${text}`);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('participants and interviews (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const as = (a: TestAccount) => ({ Authorization: `Bearer ${a.token}` });

  let lead: TestAccount;
  let worker: TestAccount; // prefix TO
  let other: TestAccount; // prefix SZ, same project
  let projectId: string;
  let surveyVersion: string;
  let guideVersion: string;
  // Project B, for isolation.
  let leadB: TestAccount;
  let projectB: string;

  async function published(owner: TestAccount, project: string, title: string, definition: FormDefinition, kind = 'SURVEY') {
    const base = `/projects/${project}`;
    const form = await api().post(`${base}/forms`).set(as(owner)).send({ title, kind }).expect(201);
    await api().put(`${base}/forms/${form.body.id}/versions/1`).set(as(owner)).send({ schemaJson: definition }).expect(200);
    const version = await api().post(`${base}/forms/${form.body.id}/versions/1/publish`).set(as(owner)).expect(200);
    return { formId: form.body.id as string, versionId: version.body.id as string };
  }

  const participantItem = (project: string, code: string, extra: object = {}) => ({
    id: randomUUID(),
    projectId: project,
    code,
    consentDate: '2026-11-20',
    recordingConsent: true,
    consentNote: 'Signed form',
    createdAt: new Date().toISOString(),
    ...extra,
  });
  const sendParticipants = (who: TestAccount, participants: object[]) =>
    api().post('/sync/participants').set(as(who)).send({ participants }).expect(200);

  /** An interview with one guide question, a follow-up, and a recording for each. */
  function interviewItem(participantId: string, versionId = guideVersion) {
    const first = audio(`first-${randomUUID()}`);
    const follow = audio(`follow-${randomUUID()}`);
    const item = {
      id: randomUUID(),
      participantId,
      formVersionId: versionId,
      startedAt: '2026-11-24T09:00:00.000Z',
      endedAt: '2026-11-24T09:45:00.000Z',
      entries: [
        { key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: 'Smiled, relaxed' },
        { key: 'f1', questionId: null, parentKey: 'q1', prompt: 'Who helped you then?', notes: 'Mentioned a cousin' },
      ],
      recordings: [
        { id: randomUUID(), entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 61_000, byteSize: first.length, sha256: sha(first) },
        { id: randomUUID(), entryKey: 'f1', mimeType: 'audio/mp4', durationMs: 20_000, byteSize: follow.length, sha256: sha(follow) },
      ],
    };
    return { item, files: [first, follow] };
  }
  const sendInterviews = (who: TestAccount, interviews: object[]) =>
    api().post('/sync/interviews').set(as(who)).send({ interviews }).expect(200);
  const upload = (who: TestAccount, id: string, bytes: Buffer, type = 'audio/mp4') =>
    api().put(`/sync/recordings/${id}`).set(as(who)).set('Content-Type', type).send(bytes);

  beforeAll(async () => {
    app = await startApp();
    prisma = app.get(PrismaService);
    lead = await createAccount(app, 'Lead');
    worker = await createAccount(app, 'Taiwo Ojo');
    other = await createAccount(app, 'Sade Zubair');
    projectId = await createProject(app, lead, 'Livelihood strategies');
    await addMember(app, projectId, worker.id, 'COLLECTOR');
    await addMember(app, projectId, other.id, 'COLLECTOR');
    surveyVersion = (await published(lead, projectId, 'General questionnaire', survey)).versionId;
    guideVersion = (await published(lead, projectId, 'Interview guide', guide, 'INTERVIEW_GUIDE')).versionId;
    leadB = await createAccount(app, 'Lead B');
    projectB = await createProject(app, leadB, 'Other study');
  });
  beforeEach(() => app.get(RateLimiter).clear());
  afterAll(async () => {
    await app?.close();
  });

  describe('participant prefixes', () => {
    it('research leads set them; unique in the project; typed any case', async () => {
      const set = (userId: string, participantPrefix: string | null) =>
        api().patch(`/projects/${projectId}/members/${userId}`).set(as(lead)).send({ participantPrefix });
      const res = await set(worker.id, ' to ').expect(200);
      expect(res.body.find((m: { userId: string }) => m.userId === worker.id).participantPrefix).toBe('TO');
      await set(other.id, 'SZ').expect(200);
      const clash = await set(other.id, 'to').expect(409);
      expect(clash.body.message).toMatch(/already uses the prefix TO/);
      await set(other.id, 'TOO-LONG1').expect(400);
      await set(other.id, 'T-O').expect(400);
      // Field workers can't set their own (or anyone's).
      await api().patch(`/projects/${projectId}/members/${worker.id}`).set(as(worker)).send({ participantPrefix: 'XX' }).expect(403);
    });

    it('the phone learns its prefix, the last number used, and each form\'s kind', async () => {
      const res = await api().get('/sync/forms').set(as(worker)).expect(200);
      const body = syncFormsResponseSchema.parse(res.body);
      expect(body.projects).toEqual([
        expect.objectContaining({ id: projectId, role: 'COLLECTOR', participantPrefix: 'TO', lastParticipantNumber: expect.any(Number) }),
      ]);
      const kinds = Object.fromEntries(body.versions.map((v) => [v.id, v.kind]));
      expect(kinds[surveyVersion]).toBe('SURVEY');
      expect(kinds[guideVersion]).toBe('INTERVIEW_GUIDE');
    });
  });

  describe('participants from the phone', () => {
    it('are stored with their consent; retries are duplicates; numbering continues from the server', async () => {
      const p = participantItem(projectId, 'TO-001');
      const first = await sendParticipants(worker, [p]);
      expect(first.body.results[0]).toMatchObject({ status: 'created', id: p.id });
      const again = await sendParticipants(worker, [p]);
      expect(again.body.results[0].status).toBe('duplicate');
      await sendParticipants(worker, [participantItem(projectId, 'TO-007')]);
      const sync = await api().get('/sync/forms').set(as(worker)).expect(200);
      expect(sync.body.projects[0].lastParticipantNumber).toBe(7);
      const mine = await api().get('/sync/participants').set(as(worker)).expect(200);
      expect(mine.body.participants.map((x: { code: string }) => x.code)).toEqual(['TO-001', 'TO-007']);
      expect(mine.body.participants[0]).toMatchObject({ consentDate: '2026-11-20', recordingConsent: true, consentNote: 'Signed form' });
    });

    it("refuses someone else's prefix, no prefix, a taken code, missing consent, and other projects", async () => {
      const results = (await sendParticipants(worker, [
        participantItem(projectId, 'SZ-001'),
        participantItem(projectB, 'TO-002'),
        participantItem(projectId, 'TO-001'), // taken above
        { ...participantItem(projectId, 'TO-003'), consentDate: undefined },
        participantItem(projectId, 'TO-3'),
      ])).body.results;
      expect(results.map((r: { status: string; errors?: { code: string }[] }) => r.errors?.[0]?.code ?? r.status)).toEqual([
        'wrong_prefix',
        'invalid_item',
        'code_taken',
        'invalid_item',
        'invalid_item',
      ]);
      const noPrefix = await createAccount(app, 'No prefix');
      await addMember(app, projectId, noPrefix.id, 'COLLECTOR');
      const refused = await sendParticipants(noPrefix, [participantItem(projectId, 'NP-001')]);
      expect(refused.body.results[0].errors[0]).toMatchObject({ code: 'wrong_prefix', message: expect.stringMatching(/ask a research lead/) });
    });
  });

  describe('surveys for a participant', () => {
    it("link to the field worker's own participant; not another worker's; not another project's", async () => {
      const mine = participantItem(projectId, 'TO-010');
      const theirs = participantItem(projectId, 'SZ-010');
      await sendParticipants(worker, [mine]);
      await sendParticipants(other, [theirs]);
      const submit = (who: TestAccount, participantId: string, formVersionId = surveyVersion) =>
        api()
          .post('/sync/submissions')
          .set(as(who))
          .send({ submissions: [{ id: randomUUID(), formVersionId, participantId, answers: { age: 30 }, collectedAt: new Date().toISOString() }] })
          .expect(200);
      expect((await submit(worker, mine.id)).body.results[0].status).toBe('created');
      expect((await submit(worker, theirs.id)).body.results[0].errors[0].code).toBe('unknown_participant');
      expect((await submit(worker, randomUUID())).body.results[0].errors[0].code).toBe('unknown_participant');
      // The research lead may fill in a survey for any participant of the project.
      expect((await submit(lead, theirs.id)).body.results[0].status).toBe('created');
      // An interview guide is not a survey.
      expect((await submit(worker, mine.id, guideVersion)).body.results[0].errors[0].code).toBe('not_a_survey');
    });
  });

  describe('interview guides', () => {
    it('hold open questions only', async () => {
      const form = await api().post(`/projects/${projectId}/forms`).set(as(lead)).send({ title: 'Bad guide', kind: 'INTERVIEW_GUIDE' }).expect(201);
      expect(form.body.kind).toBe('INTERVIEW_GUIDE');
      await api().put(`/projects/${projectId}/forms/${form.body.id}/versions/1`).set(as(lead)).send({ schemaJson: survey }).expect(200);
      const res = await api().post(`/projects/${projectId}/forms/${form.body.id}/versions/1/publish`).set(as(lead)).expect(422);
      expect(res.body.issues).toEqual([
        { path: 'schemaJson.questions.0.type', message: expect.stringMatching(/open questions only/) },
        { path: 'schemaJson.questions.1.type', message: expect.stringMatching(/open questions only/) },
      ]);
      // A form's kind never changes (database rule).
      await expect(prisma.form.update({ where: { id: form.body.id }, data: { kind: 'SURVEY' } })).rejects.toThrow();
    });
  });

  describe('recorded interviews', () => {
    let participant: ReturnType<typeof participantItem>;
    let interview: ReturnType<typeof interviewItem>;
    beforeAll(async () => {
      participant = participantItem(projectId, 'TO-020');
      await sendParticipants(worker, [participant]);
      interview = interviewItem(participant.id);
    });

    it('are stored with their entries, follow-ups and notes; retries are duplicates', async () => {
      const first = await sendInterviews(worker, [interview.item]);
      expect(first.body.results[0]).toMatchObject({ status: 'created', id: interview.item.id });
      expect((await sendInterviews(worker, [interview.item])).body.results[0].status).toBe('duplicate');
      // Changed content under the same id is not overwritten.
      const changed = { ...interview.item, endedAt: '2026-11-24T10:00:00.000Z' };
      expect((await sendInterviews(worker, [changed])).body.results[0].errors[0].code).toBe('id_conflict');
    });

    it('recordings: the exact file, by its interviewer only; sending again is harmless', async () => {
      const [first, follow] = interview.item.recordings;
      // Wrong bytes, too many bytes, wrong type, someone else.
      expect((await upload(worker, first!.id, audio('not the same'))).status).toBe(422);
      // The right size, one byte changed.
      const changed = Buffer.from(interview.files[0]!);
      changed[5]! ^= 1;
      expect((await upload(worker, first!.id, changed)).status).toBe(422);
      expect((await upload(worker, first!.id, Buffer.concat([interview.files[0]!, Buffer.from('extra')]))).status).toBe(413);
      expect((await upload(worker, first!.id, interview.files[0]!, 'text/plain')).status).toBe(415);
      expect((await upload(other, first!.id, interview.files[0]!)).status).toBe(404);
      expect((await upload(lead, first!.id, interview.files[0]!)).status).toBe(404);
      // The right file.
      const ok = await upload(worker, first!.id, interview.files[0]!).expect(200);
      expect(ok.body).toEqual({ id: first!.id, uploaded: true });
      await upload(worker, first!.id, interview.files[0]!).expect(200);
      await upload(worker, follow!.id, interview.files[1]!).expect(200);
      const stored = await prisma.recording.findMany({ where: { interviewId: interview.item.id } });
      expect(stored.every((r) => r.uploadedAt)).toBe(true);
    });

    it('a recording sent again while an earlier try hangs: the new one counts; only a few at once', async () => {
      const server = app.getHttpServer() as Server;
      if (!server.listening) await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const { port } = server.address() as AddressInfo;
      /** An upload whose phone went silent after the first bytes. */
      const hang = (id: string, bytes: Buffer) => {
        const req = httpRequest({ port, host: '127.0.0.1', method: 'PUT', path: `/sync/recordings/${id}`, headers: { ...as(worker), 'content-type': 'audio/mp4', 'content-length': bytes.length } });
        const ended = new Promise<void>((done) => req.on('close', () => done()));
        req.on('error', () => undefined);
        req.write(bytes.subarray(0, 4));
        return { req, ended };
      };
      const service = app.get(ParticipantsService) as unknown as { uploads: Map<string, unknown> };
      const someone = participantItem(projectId, 'TO-090');
      await sendParticipants(worker, [someone]);
      const sets = [interviewItem(someone.id), interviewItem(someone.id)];
      await sendInterviews(worker, sets.map((s) => s.item));
      const all = sets.flatMap((s) => s.item.recordings.map((r, i) => ({ id: r.id, bytes: s.files[i]! })));
      const hanging = all.slice(0, 3).map(({ id, bytes }) => hang(id, bytes));
      await expect.poll(() => service.uploads.size).toBe(3);

      expect((await upload(worker, all[3]!.id, all[3]!.bytes)).status).toBe(429);
      await upload(worker, all[0]!.id, all[0]!.bytes).expect(200);
      await hanging[0]!.ended;
      await expect.poll(() => service.uploads.size).toBe(2);
      await upload(worker, all[3]!.id, all[3]!.bytes).expect(200);
      hanging.forEach(({ req }) => req.destroy());
      await expect.poll(() => service.uploads.size).toBe(0);
      await upload(worker, all[1]!.id, all[1]!.bytes).expect(200);
    });

    it('half-received files of uploads that died are cleaned up; nothing else is touched', async () => {
      const dir = app.get(ConfigService).get<string>('RECORDINGS_DIR')!;
      mkdirSync(dir, { recursive: true });
      const file = (name: string, hoursAgo: number) => {
        const path = join(dir, name);
        writeFileSync(path, 'x');
        utimesSync(path, new Date(), new Date(Date.now() - hoursAgo * 3_600_000));
        return path;
      };
      const dead = file(`${randomUUID()}.${randomUUID()}.part`, 3);
      const arriving = file(`${randomUUID()}.${randomUUID()}.part`, 1);
      const recording = file(randomUUID(), 100);
      expect(await app.get(ParticipantsService).removeAbandonedUploads()).toBe(1);
      expect([dead, arriving, recording].map(existsSync)).toEqual([false, true, true]);
    });

    it('the research lead sees the participant with surveys, interviews, entries and recordings, and can play them', async () => {
      const list = participantSummarySchema.array().parse((await api().get(`/projects/${projectId}/participants`).set(as(lead)).expect(200)).body);
      expect(list.find((p) => p.code === 'TO-020')).toMatchObject({ interviewCount: 1, createdBy: { name: 'Taiwo Ojo' } });
      const detail = participantDetailSchema.parse(
        (await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(lead)).expect(200)).body,
      );
      expect(detail.interviews[0]!.entries).toEqual([
        expect.objectContaining({ key: 'q1', question: 'How did you come to Cape Town?', notes: 'Smiled, relaxed' }),
        expect.objectContaining({ key: 'f1', parentKey: 'q1', question: 'Who helped you then?', notes: 'Mentioned a cousin' }),
      ]);
      // An older interview, with a file per question: one timeline, each question where its file begins.
      const [one, two] = detail.interviews[0]!.recordings;
      expect([one!.uploaded, two!.uploaded, one!.startMs, two!.startMs]).toEqual([true, true, 0, one!.durationMs]);
      expect(detail.interviews[0]!.entries.map((e) => e.startMs)).toEqual([0, one!.durationMs]);
      const id = interview.item.recordings[0]!.id;
      const whole = await api().get(`/projects/${projectId}/recordings/${id}/audio`).set(as(lead)).buffer(true).parse(binary as never).expect(200);
      expect(Buffer.compare(whole.body as Buffer, interview.files[0]!)).toBe(0);
      expect(whole.headers['cache-control']).toBe('no-store');
      // Part of it, for seeking.
      const part = await api().get(`/projects/${projectId}/recordings/${id}/audio`).set(as(lead)).set('Range', 'bytes=0-4').buffer(true).parse(binary as never).expect(206);
      expect((part.body as Buffer).toString()).toBe('fake-');
      expect(part.headers['content-range']).toBe(`bytes 0-4/${interview.files[0]!.length}`);
      await api().get(`/projects/${projectId}/recordings/${id}/audio`).set(as(lead)).set('Range', 'bytes=999999-').expect(416);
    });

    it("downloads: an older interview's files are numbered parts; the zip holds them all, in order", async () => {
      const detail = participantDetailSchema.parse(
        (await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(lead)).expect(200)).body,
      );
      const shown = detail.interviews[0]!;
      expect(shown.number).toBe(1);
      expect(shown.zipFileName).toBe('TO-020_2026-11-24_interview-1_recordings.zip');
      const names = ['TO-020_2026-11-24_interview-1_part-1.m4a', 'TO-020_2026-11-24_interview-1_part-2.m4a'];
      expect(shown.recordings.map((r) => r.fileName)).toEqual(names);

      const zipPath = `/projects/${projectId}/interviews/${interview.item.id}/recordings.zip`;
      const res = await api().get(zipPath).set(as(lead)).buffer(true).parse(binary as never).expect(200);
      expect(res.headers['content-type']).toBe('application/zip');
      expect(res.headers['content-disposition']).toBe('attachment; filename="TO-020_2026-11-24_interview-1_recordings.zip"');
      expect(res.headers['cache-control']).toBe('no-store');
      const files = readZip(res.body as Buffer);
      expect(files.map((f) => f.name)).toEqual(names);
      expect(Buffer.compare(files[0]!.data, interview.files[0]!)).toBe(0);
      expect(Buffer.compare(files[1]!.data, interview.files[1]!)).toBe(0);

      // The interviewer may download it; another field worker and project B may not.
      await api().get(zipPath).set(as(worker)).expect(200);
      await api().get(zipPath).set(as(other)).expect(404);
      await api().get(zipPath).set(as(leadB)).expect(404);
      await api().get(`/projects/${projectB}/interviews/${interview.item.id}/recordings.zip`).set(as(leadB)).expect(404);
      // Nothing uploaded yet: nothing to zip.
      const waiting = interviewItem(participant.id).item;
      await sendInterviews(worker, [waiting]);
      await api().get(`/projects/${projectId}/interviews/${waiting.id}/recordings.zip`).set(as(lead)).expect(410);
    });

    it('returns one continuous recording with chapter offsets and an interview-level download name', async () => {
      const bytes = audio(`continuous-${randomUUID()}`);
      const item = {
        id: randomUUID(),
        participantId: participant.id,
        formVersionId: guideVersion,
        startedAt: '2026-11-26T09:00:00.000Z',
        endedAt: '2026-11-26T09:30:00.000Z',
        entries: [
          { key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: '', startMs: 0 },
          { key: 'f1', questionId: null, parentKey: 'q1', prompt: 'Who helped?', notes: '', startMs: 245_000 },
          { key: 'q2', questionId: 'first_job', parentKey: null, prompt: null, notes: '', startMs: 310_000 },
        ],
        recordings: [{ id: randomUUID(), entryKey: 'q1', mimeType: 'audio/mp4', durationMs: 1_800_000, byteSize: bytes.length, sha256: sha(bytes) }],
      };
      expect((await sendInterviews(worker, [item])).body.results[0].status).toBe('created');
      const detail = participantDetailSchema.parse(
        (await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(lead)).expect(200)).body,
      );
      const shown = detail.interviews.find((value) => value.id === item.id)!;
      expect(shown.recordings).toEqual([
        expect.objectContaining({ entryKey: 'q1', fileName: 'TO-020_2026-11-26_interview-3.m4a', uploaded: false }),
      ]);
      expect(shown.entries.map(({ question, startMs }) => ({ question, startMs }))).toEqual([
        { question: 'How did you come to Cape Town?', startMs: 0 },
        { question: 'Who helped?', startMs: 245_000 },
        { question: 'How did you find your first job here?', startMs: 310_000 },
      ]);
      const recording = item.recordings[0]!;
      await upload(worker, recording.id, bytes).expect(200);
      const zip = await api()
        .get(`/projects/${projectId}/interviews/${item.id}/recordings.zip`)
        .set(as(lead))
        .buffer(true)
        .parse(binary as never)
        .expect(200);
      expect(readZip(zip.body as Buffer).map((file) => file.name)).toEqual(['TO-020_2026-11-26_interview-3.m4a']);
      expect(Buffer.compare(readZip(zip.body as Buffer)[0]!.data, bytes)).toBe(0);
    });

    it('a very long interview in two files: numbered parts on one timeline, and a retry is still a duplicate', async () => {
      const files = [audio(`part-a-${randomUUID()}`), audio(`part-b-${randomUUID()}`)];
      const meta = (bytes: Buffer, startMs: number, durationMs: number) => ({ id: randomUUID(), entryKey: 'q1', mimeType: 'audio/mp4', durationMs, byteSize: bytes.length, sha256: sha(bytes), startMs });
      const item = {
        id: randomUUID(),
        participantId: participant.id,
        formVersionId: guideVersion,
        startedAt: '2026-11-27T09:00:00.000Z',
        endedAt: '2026-11-27T11:00:00.000Z',
        entries: [
          { key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: '', startMs: 0 },
          { key: 'q2', questionId: 'first_job', parentKey: null, prompt: null, notes: '', startMs: 5_500_000 },
        ],
        // The second one listed first: the order is in the times.
        recordings: [meta(files[1]!, 5_400_000, 600_000), meta(files[0]!, 0, 5_400_000)],
      };
      expect((await sendInterviews(worker, [item])).body.results[0].status).toBe('created');
      expect((await sendInterviews(worker, [item])).body.results[0].status).toBe('duplicate');
      const moved = { ...item, recordings: item.recordings.map((r) => ({ ...r, startMs: r.startMs + 1 })) };
      expect((await sendInterviews(worker, [moved])).body.results[0]).toMatchObject({ status: 'rejected', errors: [{ code: 'id_conflict' }] });
      const broken = { ...item, id: randomUUID(), recordings: [{ ...item.recordings[0]!, id: randomUUID(), startMs: -1 }] };
      expect((await sendInterviews(worker, [broken])).body.results[0].status).toBe('rejected');

      // Only the second part has arrived: it keeps its number.
      await upload(worker, item.recordings[0]!.id, files[1]!).expect(200);
      const zip = await api().get(`/projects/${projectId}/interviews/${item.id}/recordings.zip`).set(as(lead)).buffer(true).parse(binary as never).expect(200);
      expect(readZip(zip.body as Buffer).map((f) => f.name)).toEqual([expect.stringMatching(/^TO-020_2026-11-27_interview-\d+_part-2\.m4a$/)]);
      const detail = participantDetailSchema.parse((await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(lead)).expect(200)).body);
      const shown = detail.interviews.find((i) => i.id === item.id)!;
      expect(shown.recordings.map(({ id, startMs, uploaded }) => ({ id, startMs, uploaded }))).toEqual([
        { id: item.recordings[1]!.id, startMs: 0, uploaded: false },
        { id: item.recordings[0]!.id, startMs: 5_400_000, uploaded: true },
      ]);
      expect(shown.entries.map((e) => e.startMs)).toEqual([0, 5_500_000]);
    });

    it('transcripts: one per interview, by the lead or the interviewer, never overwriting a newer version', async () => {
      const path = `/projects/${projectId}/interviews/${interview.item.id}/transcript`;
      const save = (who: TestAccount, text: string, baseUpdatedAt: string | null) =>
        api().put(path).set(as(who)).send({ text, baseUpdatedAt });

      const first = await save(lead, 'Interviewer: Welcome.\r\nTO-020: Thank you.', null).expect(200);
      expect(first.body.transcript).toMatchObject({ text: 'Interviewer: Welcome.\nTO-020: Thank you.', updatedBy: { name: 'Lead' } });
      // The interviewer corrects it.
      const second = await save(worker, 'Corrected by the interviewer', first.body.transcript.updatedAt).expect(200);
      // The lead, still looking at the first version: refused, and told who changed it.
      const stale = await save(lead, 'The lead overwriting', first.body.transcript.updatedAt).expect(409);
      expect(stale.body.message).toMatch(/^Taiwo Ojo saved this transcript at .* after you opened it/);
      await save(lead, 'Starting a new one', null).expect(409);

      // Shown with the interview; downloads as a named text file.
      const detail = participantDetailSchema.parse(
        (await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(lead)).expect(200)).body,
      );
      const shown = detail.interviews.find((i) => i.id === interview.item.id)!;
      expect(shown.transcript).toMatchObject({ text: 'Corrected by the interviewer', updatedBy: { name: 'Taiwo Ojo' } });
      expect(shown.transcriptFileName).toMatch(/^TO-020_2026-11-24_interview-\d_transcript\.txt$/);
      const file = await api().get(`${path}.txt`).set(as(lead)).expect(200);
      expect(file.headers['content-disposition']).toBe(`attachment; filename="${shown.transcriptFileName}"`);
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.text).toBe('\uFEFFCorrected by the interviewer');

      // Another field worker, and project B: as if it didn't exist.
      await save(other, 'Not mine', second.body.transcript.updatedAt).expect(404);
      await api().get(`${path}.txt`).set(as(other)).expect(404);
      await save(leadB, 'Not ours', second.body.transcript.updatedAt).expect(404);
      await api()
        .put(`/projects/${projectB}/interviews/${interview.item.id}/transcript`)
        .set(as(leadB))
        .send({ text: 'Not ours', baseUpdatedAt: null })
        .expect(404);
      // Too long: refused before anything is stored.
      await save(lead, 'x'.repeat(500_001), second.body.transcript.updatedAt).expect(400);

      // Empty text removes it.
      expect((await save(worker, '   ', second.body.transcript.updatedAt).expect(200)).body).toEqual({ transcript: null });
      await api().get(`${path}.txt`).set(as(lead)).expect(404);
      // The database refuses an empty one too.
      await expect(
        prisma.transcript.create({ data: { interviewId: interview.item.id, text: ' ', updatedById: lead.id, updatedAt: new Date() } }),
      ).rejects.toThrow();
    });

    it("a field worker sees only their own participants and interviews", async () => {
      const list = (await api().get(`/projects/${projectId}/participants`).set(as(other)).expect(200)).body;
      expect(list.every((p: { code: string }) => p.code.startsWith('SZ-'))).toBe(true);
      await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(other)).expect(404);
      await api().get(`/projects/${projectId}/recordings/${interview.item.recordings[0]!.id}/audio`).set(as(other)).expect(404);
      // Their own: allowed.
      await api().get(`/projects/${projectId}/participants/${participant.id}`).set(as(worker)).expect(200);
    });

    it('refuses recordings without recording consent, unknown questions, surveys as guides, and others\' participants', async () => {
      const noAudio = participantItem(projectId, 'TO-021', { recordingConsent: false });
      await sendParticipants(worker, [noAudio]);
      const results = (await sendInterviews(worker, [
        interviewItem(noAudio.id).item,
        { ...interviewItem(participant.id).item, entries: [{ key: 'q1', questionId: 'nope', parentKey: null, prompt: null, notes: '' }], recordings: [] },
        interviewItem(participant.id, surveyVersion).item,
        interviewItem(randomUUID()).item,
      ])).body.results;
      expect(results.map((r: { errors: { code: string }[] }) => r.errors[0]!.code)).toEqual([
        'no_recording_consent',
        'unknown_question',
        'invalid_item',
        'unknown_participant',
      ]);
      // Another field worker's participant, in the same project: refused.
      const theirs = participantItem(projectId, 'SZ-020');
      await sendParticipants(other, [theirs]);
      const notMine = (await sendInterviews(worker, [{ ...interviewItem(theirs.id).item, recordings: [] }])).body.results[0];
      expect(notMine.errors[0].code).toBe('unknown_participant');
      // Notes only, without recordings: fine, even without recording consent.
      const notesOnly = { ...interviewItem(noAudio.id).item, recordings: [] };
      expect((await sendInterviews(worker, [notesOnly])).body.results[0].status).toBe('created');
    });

    it('a follow-up must follow an earlier entry; a recording must belong to an entry', async () => {
      const base = interviewItem(participant.id).item;
      const results = (await sendInterviews(worker, [
        { ...base, entries: [{ key: 'f1', questionId: null, parentKey: 'q9', prompt: 'Why?', notes: '' }], recordings: [] },
        { ...base, recordings: [{ ...base.recordings[0]!, entryKey: 'zz' }] },
      ])).body.results;
      expect(results.every((r: { errors: { code: string }[] }) => r.errors[0]!.code === 'invalid_item')).toBe(true);
    });

    it('database rules: participants and interviews never change; a recording only gets its upload time', async () => {
      await expect(prisma.participant.update({ where: { id: participant.id }, data: { recordingConsent: false } })).rejects.toThrow();
      await expect(prisma.interview.delete({ where: { id: interview.item.id } })).rejects.toThrow();
      await expect(prisma.recording.update({ where: { id: interview.item.recordings[0]!.id }, data: { sha256: 'a'.repeat(64) } })).rejects.toThrow();
      // Nor its start time, not even together with the upload time.
      const someone = participantItem(projectId, 'TO-091');
      await sendParticipants(worker, [someone]);
      const waiting = interviewItem(someone.id);
      await sendInterviews(worker, [waiting.item]);
      const { id } = waiting.item.recordings[0]!;
      await expect(prisma.recording.update({ where: { id }, data: { uploadedAt: new Date(), startMs: 5 } })).rejects.toThrow(/only uploadedAt/);
    });
  });

  describe('isolation between projects', () => {
    it("project B's lead can't read, play, use or upload anything of project A's participants", async () => {
      const p = participantItem(projectId, 'TO-030');
      await sendParticipants(worker, [p]);
      const { item, files } = interviewItem(p.id);
      await sendInterviews(worker, [item]);
      await upload(worker, item.recordings[0]!.id, files[0]!).expect(200);

      await api().get(`/projects/${projectId}/participants`).set(as(leadB)).expect(404);
      await api().get(`/projects/${projectId}/participants/${p.id}`).set(as(leadB)).expect(404);
      await api().get(`/projects/${projectId}/recordings/${item.recordings[0]!.id}/audio`).set(as(leadB)).expect(404);
      // Through their own project's URL, with A's ids: not found either.
      await api().get(`/projects/${projectB}/participants/${p.id}`).set(as(leadB)).expect(404);
      await api().get(`/projects/${projectB}/recordings/${item.recordings[0]!.id}/audio`).set(as(leadB)).expect(404);
      const listB = await api().get(`/projects/${projectB}/participants`).set(as(leadB)).expect(200);
      expect(listB.body).toEqual([]);
      // Using A's participant from project B: refused, nothing stored.
      const surveyB = await published(leadB, projectB, 'B survey', survey);
      const guideB = await published(leadB, projectB, 'B guide', guide, 'INTERVIEW_GUIDE');
      const s = await api()
        .post('/sync/submissions')
        .set(as(leadB))
        .send({ submissions: [{ id: randomUUID(), formVersionId: surveyB.versionId, participantId: p.id, answers: { age: 1 }, collectedAt: new Date().toISOString() }] })
        .expect(200);
      expect(s.body.results[0].errors[0].code).toBe('unknown_participant');
      const i = await sendInterviews(leadB, [{ ...interviewItem(p.id, guideB.versionId).item, recordings: [] }]);
      expect(i.body.results[0].errors[0].code).toBe('unknown_participant');
      await upload(leadB, item.recordings[1]!.id, files[1]!).expect(404);
      // Someone in both projects can't use A's participant with B's forms either.
      await addMember(app, projectB, lead.id, 'COLLECTOR');
      const both = await api()
        .post('/sync/submissions')
        .set(as(lead))
        .send({ submissions: [{ id: randomUUID(), formVersionId: surveyB.versionId, participantId: p.id, answers: { age: 1 }, collectedAt: new Date().toISOString() }] })
        .expect(200);
      expect(both.body.results[0].errors[0].code).toBe('unknown_participant');
      const bothInterview = await sendInterviews(lead, [{ ...interviewItem(p.id, guideB.versionId).item, recordings: [] }]);
      expect(bothInterview.body.results[0].errors[0].code).toBe('unknown_participant');
      // And the database refuses a cross-project link even if the API didn't.
      await expect(
        prisma.submission.create({
          data: { id: randomUUID(), formVersionId: surveyB.versionId, enumeratorId: leadB.id, participantId: p.id, answersJson: { age: 1 }, collectedAt: new Date() },
        }),
      ).rejects.toThrow();
    });
  });
});

/** Collects a binary response body into a Buffer (supertest parses text by default). */
// (Typed loosely: supertest declares the response as its own type, but it is a Node stream.)
function binary(response: unknown, callback: (err: Error | null, body: Buffer) => void) {
  const res = response as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}
