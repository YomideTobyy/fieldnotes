import { randomUUID } from 'node:crypto';
import {
  syncInterviewItemSchema,
  syncParticipantItemSchema,
  type FormDefinition,
  type SyncFormVersion,
  type SyncSubmissionsResponseParsed,
} from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import { OfflineError } from '../api/client';
import { nodeSqlite } from '../db/node-sqlite';
import { migrate, oneTransactionAtATime } from '../db/sql';
import { getVersion, saveVersions, switchServer, type LocalFormVersion } from '../forms/form-store';
import { finishInterview, saveAnswers, startInterview } from '../interviews/interview-store';
import { uploadQueued, type UploadItem } from '../interviews/upload';
import {
  addParticipant,
  getParticipant,
  listParticipants,
  nextParticipantCode,
  queuedParticipants,
  rememberServerParticipants,
} from './participant-store';
import {
  addFollowUp,
  addRecording,
  captureStarted,
  captureStopped,
  deleteRecordings,
  discardRecordedInterview,
  finishRecordedInterview,
  forgetOldRecorded,
  forgetPieces,
  getRecordedInterview,
  interruptedInterviews,
  listPieces,
  listRecordings,
  namedFiles,
  pendingRecordings,
  queuedRecordedInterviews,
  recordedSummary,
  relocateFiles,
  retryFailedRecordings,
  saveEntries,
  startRecordedInterview,
  type RecordedEntry,
} from './recorded-interview-store';
import { uploadParticipants, uploadRecordedInterviews, uploadRecordingFiles } from './upload-fieldwork';
import { forgetRemoved } from './removed';

const SERVER = 'http://192.168.1.20:3002';
const TAIWO = randomUUID();
const SADE = randomUUID();
const PROJECT = randomUUID();

const surveyDefinition: FormDefinition = {
  questions: [{ id: 'age', type: 'number', label: 'Age', required: true }],
};
const guideDefinition: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'How did you come to Cape Town?', required: false },
    { id: 'first_job', type: 'long_text', label: 'How did you find your first job?', required: false },
    { id: 'now', type: 'long_text', label: 'How do you make a living now?', required: false },
  ],
};

function version(kind: SyncFormVersion['kind'], definition: FormDefinition, title: string): SyncFormVersion {
  return {
    id: randomUUID(),
    formId: randomUUID(),
    projectId: PROJECT,
    kind,
    title,
    version: 1,
    schemaJson: definition,
    publishedAt: '2026-11-20T10:00:00.000Z',
  };
}

async function setup() {
  const db = nodeSqlite();
  await migrate(db);
  await switchServer(db, SERVER);
  const s = version('SURVEY', surveyDefinition, 'General questionnaire');
  const g = version('INTERVIEW_GUIDE', guideDefinition, 'Livelihoods guide');
  await saveVersions(db, [s, g], SERVER);
  const survey = (await getVersion(db, s.id)) as LocalFormVersion;
  const guide = (await getVersion(db, g.id)) as LocalFormVersion;
  const add = (extra: Partial<Parameters<typeof addParticipant>[1]> = {}) =>
    addParticipant(db, {
      serverUrl: SERVER,
      userId: TAIWO,
      projectId: PROJECT,
      prefix: 'TO',
      serverLast: 0,
      consentDate: '2026-11-24',
      recordingConsent: true,
      consentNote: ' Signed form ',
      newId: randomUUID,
      ...extra,
    });
  return { db, survey, guide, add };
}

/** A server answer: every item accepted (or the given indexes refused). */
function accepted(items: unknown[], refused: number[] = []): SyncSubmissionsResponseParsed {
  return {
    results: items.map((item, index) =>
      refused.includes(index)
        ? { index, status: 'rejected' as const, errors: [{ code: 'code_taken', path: 'code', message: 'Taken.' }] }
        : { index, status: 'created' as const, id: (item as { id: string }).id },
    ),
  } as SyncSubmissionsResponseParsed;
}

describe('participants on the phone', () => {
  it('get the next code after the server\'s and the phone\'s own, with consent kept', async () => {
    const { db, add } = await setup();
    expect(await nextParticipantCode(db, { serverUrl: SERVER, projectId: PROJECT, prefix: 'TO', serverLast: 4 })).toBe('TO-005');
    const first = await add({ serverLast: 4 });
    expect(first).toMatchObject({ code: 'TO-005', consentDate: '2026-11-24', recordingConsent: true, consentNote: 'Signed form', status: 'queued' });
    // The phone's own count goes on, even if the server's number is older.
    expect((await add({ serverLast: 2 })).code).toBe('TO-006');
    // Another prefix in the same project counts on its own.
    expect((await add({ prefix: 'SZ', userId: SADE })).code).toBe('SZ-001');
    expect((await listParticipants(db, { serverUrl: SERVER, userId: TAIWO, projectId: PROJECT })).map((p) => p.code)).toEqual(['TO-005', 'TO-006']);
  });

  it('cannot be added without a real consent date', async () => {
    const { add } = await setup();
    await expect(add({ consentDate: '' })).rejects.toThrow(/day consent was given/);
    await expect(add({ consentDate: '24/11/2026' })).rejects.toThrow(/day consent was given/);
  });

  it('are sent once in the shape the server checks, and marked by its answer', async () => {
    const { db, add } = await setup();
    const a = await add();
    const b = await add();
    const sent: unknown[][] = [];
    const result = await uploadParticipants(db, TAIWO, async (items) => {
      sent.push(items);
      for (const item of items) expect(syncParticipantItemSchema.safeParse(item).success).toBe(true);
      return accepted(items, [1]);
    });
    expect(result).toEqual({ sent: 1, rejected: 1, sessionEnded: false });
    expect((await getParticipant(db, a.id))?.status).toBe('sent');
    expect(await getParticipant(db, b.id)).toMatchObject({ status: 'rejected', problems: [{ code: 'code_taken', message: 'Taken.' }] });
    // Nothing left to send.
    expect(await queuedParticipants(db, TAIWO)).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('offline or a lost session: they stay queued', async () => {
    const { db, add } = await setup();
    await add();
    await expect(
      uploadParticipants(db, TAIWO, async () => {
        throw new OfflineError(SERVER, new Error('no network'));
      }),
    ).rejects.toBeInstanceOf(OfflineError);
    expect(await uploadParticipants(db, TAIWO, async () => null)).toEqual({ sent: 0, rejected: 0, sessionEnded: true });
    expect(await queuedParticipants(db, TAIWO)).toHaveLength(1);
  });

  it("the server's list (after a reset) is kept as sent, and numbering continues after it", async () => {
    const { db, add } = await setup();
    await rememberServerParticipants(db, SERVER, TAIWO, [
      { id: randomUUID(), projectId: PROJECT, code: 'TO-007', consentDate: '2026-11-01', recordingConsent: false, consentNote: null, createdAt: '2026-11-01T09:00:00.000Z' },
    ]);
    expect(await queuedParticipants(db, TAIWO)).toEqual([]);
    expect((await add()).code).toBe('TO-008');
  });

  it('surveys name their participant when sent', async () => {
    const { db, survey, add } = await setup();
    const p = await add();
    const s = await startInterview(db, { userId: TAIWO, version: survey, participantId: p.id, newId: randomUUID });
    expect(s.participantId).toBe(p.id);
    await saveAnswers(db, s.id, { age: 30 });
    await finishInterview(db, s.id, surveyDefinition, { newId: randomUUID });
    // And one without a participant (no prefix in a project): the field is left out.
    const anonymous = await startInterview(db, { userId: TAIWO, version: survey, newId: randomUUID });
    await saveAnswers(db, anonymous.id, { age: 41 });
    await finishInterview(db, anonymous.id, surveyDefinition, { newId: randomUUID });
    const sent: UploadItem[] = [];
    await uploadQueued(db, TAIWO, async (items) => {
      sent.push(...items);
      return accepted(items);
    });
    expect(sent.find((i) => i.id === s.id)?.participantId).toBe(p.id);
    expect(sent.find((i) => i.id === anonymous.id)).not.toHaveProperty('participantId');
  });
});

describe('recorded interviews on the phone', () => {
  async function started() {
    const ctx = await setup();
    const participant = await ctx.add();
    const interview = await startRecordedInterview(ctx.db, { userId: TAIWO, participantId: participant.id, guide: ctx.guide, newId: randomUUID, now: new Date('2026-09-30T10:00:00Z') });
    const take = (entryKey: string, bytes = 1000) =>
      addRecording(ctx.db, {
        id: randomUUID(),
        interviewId: interview.id,
        entryKey,
        startMs: null,
        uri: `file:///recordings/${randomUUID()}.m4a`,
        mimeType: 'audio/mp4',
        durationMs: 61_500.4,
        byteSize: bytes,
        sha256: 'a'.repeat(64),
      });
    return { ...ctx, participant, interview, take };
  }

  it('start with one entry per guide question, in order', async () => {
    const { interview } = await started();
    expect(interview.status).toBe('recording');
    expect(interview.entries.map((e) => e.questionId)).toEqual(['arrival', 'first_job', 'now']);
    expect(interview.entries.every((e) => e.parentKey === null && e.notes === '')).toBe(true);
  });

  it('follow-ups go after their question and its earlier follow-ups', () => {
    const q = (key: string): RecordedEntry => ({ key, questionId: key, parentKey: null, prompt: null, notes: '' });
    let entries = [q('a'), q('b')];
    entries = addFollowUp(entries, 'a', ' Who helped? ', 'f1');
    entries = addFollowUp(entries, 'f1', 'Your cousin?', 'f2'); // a follow-up of a follow-up
    entries = addFollowUp(entries, 'a', 'And then?', 'f3');
    expect(entries.map((e) => e.key)).toEqual(['a', 'f1', 'f2', 'f3', 'b']);
    expect(entries[1]).toEqual({ key: 'f1', questionId: null, parentKey: 'a', prompt: 'Who helped?', notes: '', startMs: null });
  });

  it('what only this phone needs (ticks) is not sent; the times are', async () => {
    const { db, interview } = await started();
    const [first, second] = interview.entries;
    await saveEntries(db, interview.id, [{ ...first!, startMs: 0, auto: true }, { ...second!, done: true }, interview.entries[2]!]);
    expect(await finishRecordedInterview(db, interview.id)).toBe('finished');
    const [queued] = await queuedRecordedInterviews(db, TAIWO);
    // The third was never reached; the second was ticked, so it was asked.
    expect(queued?.entries).toEqual([
      { key: first!.key, questionId: 'arrival', parentKey: null, prompt: null, notes: '', startMs: 0 },
      { key: second!.key, questionId: 'first_job', parentKey: null, prompt: null, notes: '' },
    ]);
    expect(syncInterviewItemSchema.safeParse(queued).success).toBe(true);
  });

  it('can not be finished while the recording is not stopped', async () => {
    const { db, interview } = await started();
    await saveEntries(db, interview.id, interview.entries.map((e) => ({ ...e, done: true })));
    await captureStarted(db, interview.id, { number: 1, uri: 'file:///Audio/1.aac' });
    expect(await finishRecordedInterview(db, interview.id)).toBe('recording');
    expect((await getRecordedInterview(db, interview.id))?.status).toBe('recording');
    expect(await interruptedInterviews(db, TAIWO)).toEqual([{ id: interview.id, guideTitle: interview.guideTitle, participantCode: 'TO-001' }]);
    expect(await interruptedInterviews(db, SADE)).toEqual([]);
    await captureStopped(db, interview.id);
    expect(await finishRecordedInterview(db, interview.id)).toBe('finished');
    // Its raw pieces can go now; those of an unfinished interview never.
    // One whose sound is in no finished recording stays.
    expect(await forgetPieces(db)).toEqual([]);
    await db.runAsync('UPDATE recording_pieces SET saved = 1');
    expect(await forgetPieces(db)).toEqual(['file:///Audio/1.aac']);
    expect(await forgetPieces(db)).toEqual([]);
  });

  it('deleting the recording keeps the notes and ticks, not the times', async () => {
    const { db, interview, take } = await started();
    const [first] = interview.entries;
    await saveEntries(db, interview.id, interview.entries.map((e) => (e.key === first!.key ? { ...e, notes: 'Smiled', done: true, startMs: 4000 } : e)));
    const t = await take(first!.key);
    await captureStarted(db, interview.id, { number: 1, uri: 'file:///Audio/1.aac' });
    expect(await deleteRecordings(db, interview.id)).toEqual([t.uri, 'file:///Audio/1.aac']);
    const now = await getRecordedInterview(db, interview.id);
    expect(now).toMatchObject({ capture: 'idle', status: 'recording' });
    expect(now!.entries[0]).toMatchObject({ notes: 'Smiled', done: true, startMs: null });
    expect(await listRecordings(db, interview.id)).toEqual([]);
    expect(await listPieces(db, interview.id)).toEqual([]);
  });

  it('a recording in several files says where each begins; a single one does not (older servers refuse it)', async () => {
    const { db, interview } = await started();
    const file = (startMs: number) => ({ id: randomUUID(), interviewId: interview.id, entryKey: interview.entries[0]!.key, uri: `file:///${startMs}.m4a`, mimeType: 'audio/mp4', durationMs: 5_400_000, byteSize: 10, sha256: 'a'.repeat(64), startMs });
    await addRecording(db, file(0));
    await finishRecordedInterview(db, interview.id);
    expect((await queuedRecordedInterviews(db, TAIWO))[0]!.recordings[0]).not.toHaveProperty('startMs');
    await addRecording(db, file(5_400_000));
    const [queued] = await queuedRecordedInterviews(db, TAIWO);
    expect(queued!.recordings.map((r) => r.startMs)).toEqual([0, 5_400_000]);
    expect(syncInterviewItemSchema.safeParse(queued).success).toBe(true);
  });

  it('finishing leaves out questions not asked, and the result is what the server accepts', async () => {
    const { db, interview, take } = await started();
    const [arrival, firstJob] = interview.entries;
    let entries = interview.entries.map((e) => (e.key === firstJob!.key ? { ...e, notes: 'Laughed' } : e));
    entries = addFollowUp(entries, arrival!.key, 'Who helped you?', 'f-1');
    expect(await saveEntries(db, interview.id, entries)).toBe(true);
    await take('f-1');

    expect(await finishRecordedInterview(db, interview.id, new Date('2026-11-24T10:00:00Z'))).toBe('finished');
    const done = await getRecordedInterview(db, interview.id);
    // "arrival" stays (its follow-up was asked); "now" was never asked.
    expect(done?.entries.map((e) => e.key)).toEqual([arrival!.key, 'f-1', firstJob!.key]);
    expect(done?.status).toBe('queued');
    // No more changes once finished.
    expect(await saveEntries(db, interview.id, [])).toBe(false);
    expect(await deleteRecordings(db, interview.id)).toEqual([]);
    expect(await listRecordings(db, interview.id)).toHaveLength(1);

    const [queued] = await queuedRecordedInterviews(db, TAIWO);
    const check = syncInterviewItemSchema.safeParse(queued);
    expect(check.error?.issues ?? []).toEqual([]);
    expect(queued?.recordings).toEqual([expect.objectContaining({ entryKey: 'f-1', durationMs: 61_500, byteSize: 1000 })]);
  });

  it('a phone clock set back never makes an interview end before it started', async () => {
    const { db, interview } = await started();
    await saveEntries(db, interview.id, interview.entries.map((e, i) => (i === 0 ? { ...e, notes: 'Quiet' } : e)));
    await finishRecordedInterview(db, interview.id, new Date('2026-01-01T00:00:00Z'));
    expect((await getRecordedInterview(db, interview.id))?.endedAt).toBe(interview.startedAt);
  });

  it('nothing asked: nothing to finish; discarding removes it and returns the files to delete', async () => {
    const { db, interview, take } = await started();
    expect(await finishRecordedInterview(db, interview.id)).toBe('empty');
    const t = await take(interview.entries[0]!.key);
    await captureStarted(db, interview.id, { number: 1, uri: 'file:///Audio/1.aac' });
    expect(await discardRecordedInterview(db, interview.id)).toEqual([t.uri, 'file:///Audio/1.aac']);
    expect(await listPieces(db, interview.id)).toEqual([]);
    expect(await getRecordedInterview(db, interview.id)).toBeNull();
    expect(await listRecordings(db, interview.id)).toEqual([]);
  });

  it('send the details first, then each audio file of the ones the server took', async () => {
    const { db, interview, take } = await started();
    const key = interview.entries[0]!.key;
    const ok = await take(key);
    const gone = await take(key);
    const refused = await take(key);
    await finishRecordedInterview(db, interview.id);

    // Before the details are sent, no audio goes (but it counts as waiting).
    expect(await recordedSummary(db, TAIWO)).toMatchObject({ waiting: 1, audioWaiting: 3 });
    expect(await pendingRecordings(db, TAIWO)).toEqual([]);
    expect(await uploadRecordedInterviews(db, TAIWO, async (items) => accepted(items))).toEqual({ sent: 1, rejected: 0, sessionEnded: false });
    expect(await recordedSummary(db, TAIWO)).toMatchObject({ waiting: 0, audioWaiting: 3 });

    const put: string[] = [];
    const result = await uploadRecordingFiles(db, TAIWO, async ({ id }) => {
      put.push(id);
      return id === gone.id ? 'gone' : id === refused.id ? 'rejected' : 'uploaded';
    });
    expect(result).toEqual({ sent: 1, rejected: 2, sessionEnded: false });
    expect(put).toEqual([ok.id, gone.id, refused.id]);
    expect((await listRecordings(db, interview.id)).map((r) => r.status)).toEqual(['uploaded', 'failed', 'failed']);
    expect(await recordedSummary(db, TAIWO)).toMatchObject({ audioWaiting: 0, audioFailed: 2 });
    // "Send now" tries those once more (never another account's).
    await retryFailedRecordings(db, SADE);
    expect((await recordedSummary(db, TAIWO)).audioFailed).toBe(2);
    await retryFailedRecordings(db, TAIWO);
    expect(await recordedSummary(db, TAIWO)).toMatchObject({ audioWaiting: 2, audioFailed: 0 });
  });

  it('a file that does not get through goes last next time, so it holds up nothing', async () => {
    const { db, interview, take } = await started();
    const big = await take(interview.entries[0]!.key);
    const small = await take(interview.entries[0]!.key);
    await finishRecordedInterview(db, interview.id);
    await uploadRecordedInterviews(db, TAIWO, async (items) => accepted(items));
    const late = new Set<string>();
    const tried: string[] = [];
    const send = async ({ id }: { id: string }) => {
      tried.push(id);
      if (id === big.id) throw new OfflineError('http://x', new Error('HTTP 408'));
      return 'uploaded' as const;
    };
    await expect(uploadRecordingFiles(db, TAIWO, send, late)).rejects.toThrow(OfflineError);
    await expect(uploadRecordingFiles(db, TAIWO, send, late)).rejects.toThrow(OfflineError);
    expect(tried).toEqual([big.id, small.id, big.id]);
    expect((await pendingRecordings(db, TAIWO)).map((r) => r.id)).toEqual([big.id]);
  });

  it('knows which sound files belong to an interview, also after the folder moved', async () => {
    const { db, interview } = await started();
    await captureStarted(db, interview.id, { number: 1, uri: 'file:///old/Documents/Audio/a.aac' });
    expect([...(await namedFiles(db))]).toEqual(['a.aac']);
    await relocateFiles(db, 'file:///new/Documents');
    expect((await listPieces(db, interview.id))[0]!.uri).toBe('file:///new/Documents/Audio/a.aac');
    await relocateFiles(db, 'file:///new/Documents/');
    expect((await listPieces(db, interview.id))[0]!.uri).toBe('file:///new/Documents/Audio/a.aac');
  });

  it('a lost session stops the audio uploads, leaving the rest for later', async () => {
    const { db, interview, take } = await started();
    await take(interview.entries[0]!.key);
    await finishRecordedInterview(db, interview.id);
    await uploadRecordedInterviews(db, TAIWO, async (items) => accepted(items));
    expect(await uploadRecordingFiles(db, TAIWO, async () => null)).toEqual({ sent: 0, rejected: 0, sessionEnded: true });
    expect(await pendingRecordings(db, TAIWO)).toHaveLength(1);
  });

  it('after 30 days, sent interviews with every file uploaded are removed from the phone', async () => {
    const { db, interview, take } = await started();
    const t = await take(interview.entries[0]!.key);
    await finishRecordedInterview(db, interview.id, new Date('2026-10-01T10:00:00Z'));
    await uploadRecordedInterviews(db, TAIWO, async (items) => accepted(items));
    // Not while the audio is still waiting.
    expect(await forgetOldRecorded(db, new Date('2026-11-24T10:00:00Z'))).toEqual([]);
    await uploadRecordingFiles(db, TAIWO, async () => 'uploaded');
    // Not too soon.
    expect(await forgetOldRecorded(db, new Date('2026-10-15T10:00:00Z'))).toEqual([]);
    expect(await forgetOldRecorded(db, new Date('2026-11-24T10:00:00Z'))).toEqual([t.uri]);
    expect(await getRecordedInterview(db, interview.id)).toBeNull();
  });
});

describe('work removed on the server by a research lead (Phase 11b)', () => {
  /** A server answer refusing every item as erased. */
  const erasedAnswer = (items: unknown[]) =>
    ({
      results: items.map((_, index) => ({ index, status: 'rejected' as const, errors: [{ questionId: null, code: 'erased', message: 'Erased.' }] })),
    }) as unknown as SyncSubmissionsResponseParsed;

  async function survey(ctx: Awaited<ReturnType<typeof setup>>, participantId: string) {
    const s = await startInterview(ctx.db, { userId: TAIWO, version: ctx.survey, participantId, newId: randomUUID });
    await saveAnswers(ctx.db, s.id, { age: 30 });
    await finishInterview(ctx.db, s.id, surveyDefinition, { newId: randomUUID });
    return s.id;
  }
  async function recorded(ctx: Awaited<ReturnType<typeof setup>>, participantId: string) {
    const interview = await startRecordedInterview(ctx.db, { userId: TAIWO, participantId, guide: ctx.guide, newId: randomUUID });
    const file = await addRecording(ctx.db, {
      id: randomUUID(),
      interviewId: interview.id,
      entryKey: interview.entries[0]!.key,
      startMs: 0,
      uri: `file:///recordings/${randomUUID()}.m4a`,
      mimeType: 'audio/mp4',
      durationMs: 1000,
      byteSize: 1000,
      sha256: 'a'.repeat(64),
    });
    await finishRecordedInterview(ctx.db, interview.id);
    return { id: interview.id, uri: file.uri };
  }
  const surveyRow = (ctx: Awaited<ReturnType<typeof setup>>, id: string) =>
    ctx.db.getFirstAsync<{ status: string }>('SELECT status FROM interviews WHERE id = ?', id);

  it('a survey sent again after it was erased is removed from the phone, not marked as a problem', async () => {
    const ctx = await setup();
    const p = await ctx.add();
    const id = await survey(ctx, p.id);
    const result = await uploadQueued(ctx.db, TAIWO, async (items) => erasedAnswer(items));
    expect(result).toMatchObject({ sent: 0, rejected: 0, dropped: 1, remaining: 0 });
    expect(await surveyRow(ctx, id)).toBeNull();
  });

  it('a recorded interview sent again after it was erased goes with its audio, and is not sent again', async () => {
    const ctx = await setup();
    const p = await ctx.add();
    const r = await recorded(ctx, p.id);
    const result = await uploadRecordedInterviews(ctx.db, TAIWO, async (items) => erasedAnswer(items));
    expect(result.dropFiles).toEqual([r.uri]);
    expect(await getRecordedInterview(ctx.db, r.id)).toBeNull();
    let asked = 0;
    await uploadRecordedInterviews(ctx.db, TAIWO, async (items) => {
      asked += items.length;
      return accepted(items);
    });
    expect(asked).toBe(0);
  });

  it('only sent work is forgotten; what is not sent yet is never touched by the server', async () => {
    const ctx = await setup();
    const p = await ctx.add();
    const sentSurvey = await survey(ctx, p.id);
    await uploadQueued(ctx.db, TAIWO, async (items) => accepted(items));
    const unsentSurvey = await survey(ctx, p.id);
    const sentInterview = await recorded(ctx, p.id);
    await uploadRecordedInterviews(ctx.db, TAIWO, async (items) => accepted(items));
    await uploadRecordingFiles(ctx.db, TAIWO, async () => 'uploaded');
    const unsentInterview = await recorded(ctx, p.id);

    const all = [sentSurvey, unsentSurvey, sentInterview.id, unsentInterview.id];
    // Another account's list changes nothing of Taiwo's.
    expect(await forgetRemoved(ctx.db, SADE, { voided: all, erased: [] })).toEqual({ forgotten: 0, uris: [] });
    const result = await forgetRemoved(ctx.db, TAIWO, { voided: [sentSurvey], erased: [unsentSurvey, sentInterview.id, unsentInterview.id] });
    expect(result).toEqual({ forgotten: 2, uris: [sentInterview.uri] });
    expect(await surveyRow(ctx, sentSurvey)).toBeNull();
    expect(await surveyRow(ctx, unsentSurvey)).toMatchObject({ status: 'queued' });
    expect(await getRecordedInterview(ctx.db, sentInterview.id)).toBeNull();
    expect(await getRecordedInterview(ctx.db, unsentInterview.id)).not.toBeNull();
  });

  it('a voided interview stays until all its audio has reached the server (it may be restored)', async () => {
    const ctx = await setup();
    const p = await ctx.add();
    const r = await recorded(ctx, p.id);
    await uploadRecordedInterviews(ctx.db, TAIWO, async (items) => accepted(items));
    expect(await forgetRemoved(ctx.db, TAIWO, { voided: [r.id], erased: [] })).toEqual({ forgotten: 0, uris: [] });
    expect(await getRecordedInterview(ctx.db, r.id)).not.toBeNull();
    await uploadRecordingFiles(ctx.db, TAIWO, async () => 'uploaded');
    expect(await forgetRemoved(ctx.db, TAIWO, { voided: [r.id], erased: [] })).toEqual({ forgotten: 1, uris: [r.uri] });
  });
});

describe('the phone database', () => {
  it('runs transactions started at the same moment one after another', async () => {
    const raw = nodeSqlite();
    await migrate(raw);
    const write = (db: typeof raw, key: string) =>
      db.withTransactionAsync(async () => {
        await db.runAsync('INSERT INTO meta (key, value) VALUES (?, ?)', key, '1');
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    // Unqueued, two at once trip over each other (what happened at sign-in).
    await expect(Promise.all([write(raw, 'a'), write(raw, 'b')])).rejects.toThrow();
    const db = oneTransactionAtATime(nodeSqlite());
    await migrate(db);
    await Promise.all([write(db as typeof raw, 'a'), write(db as typeof raw, 'b'), write(db as typeof raw, 'c')]);
    expect(await db.getAllAsync<{ key: string }>("SELECT key FROM meta WHERE key IN ('a', 'b', 'c') ORDER BY key")).toHaveLength(3);
    // A failed one doesn't block the ones after it.
    await expect(db.withTransactionAsync(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await write(db as typeof raw, 'd');
  });
});

describe('recording ids', () => {
  it('are valid UUIDs (version 7) that sort in the order they were made', async () => {
    const { uuidV7 } = await import('./ids');
    const { randomBytes } = await import('node:crypto');
    const { z } = await import('zod');
    const first = uuidV7(Date.parse('2026-11-26T09:30:00.000Z'), randomBytes(10));
    const second = uuidV7(Date.parse('2026-11-26T09:30:00.001Z'), randomBytes(10));
    const later = uuidV7(Date.parse('2026-11-26T10:00:00.000Z'), new Uint8Array(10).fill(0));
    for (const id of [first, second, later]) {
      expect(z.uuid().safeParse(id).success).toBe(true);
      expect(id[14]).toBe('7');
    }
    expect([later, second, first].sort()).toEqual([first, second, later]);
  });
});
