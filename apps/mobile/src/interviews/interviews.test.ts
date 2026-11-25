import { randomUUID } from 'node:crypto';
import type { FormDefinition, SyncFormVersion, SyncSubmissionsResponseParsed } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import { OfflineError, ServerError } from '../api/client';
import { nodeSqlite } from '../db/node-sqlite';
import { migrate } from '../db/sql';
import { getMeta, getVersion, listForms, saveProjects, saveVersions, switchServer, type LocalFormVersion } from '../forms/form-store';
import { syncForms } from '../forms/sync-forms';
import {
  deleteInterview,
  finishInterview,
  forgetOldSent,
  getInterview,
  saveAnswers,
  startInterview,
  summary,
  unsentCount,
} from './interview-store';
import { numberAnswer, todayIso } from './answer-text';
import { batches, uploadQueued, utf8Length, type UploadItem } from './upload';

const SERVER = 'http://192.168.18.3:3000';
const ENO = randomUUID();
const ADA = randomUUID();

const definition: FormDefinition = {
  questions: [
    { id: 'size', type: 'number', label: 'Household size', required: true, min: 1, max: 30 },
    {
      id: 'water',
      type: 'single_choice',
      label: 'Main water source',
      required: true,
      choices: [
        { id: 'tap', label: 'Tap' },
        { id: 'well', label: 'Well' },
      ],
    },
    { id: 'notes', type: 'long_text', label: 'Notes', required: false },
  ],
};

function syncVersion(title = 'Household survey'): SyncFormVersion {
  return {
    id: randomUUID(),
    formId: randomUUID(),
    projectId: randomUUID(),
    kind: 'SURVEY' as const,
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
  const v = syncVersion();
  await saveVersions(db, [v], SERVER);
  const version = (await getVersion(db, v.id)) as LocalFormVersion;
  const start = (userId = ENO) => startInterview(db, { userId, version, newId: randomUUID });
  const finish = (id: string, newId = randomUUID, now?: Date) => finishInterview(db, id, definition, { newId, now });
  return { db, version, start, finish };
}

const good = { size: 4, water: 'tap', notes: '  Friendly  ' };

describe('filling in an interview on the phone', () => {
  it('starts as an empty draft, saves as it goes, and can be continued', async () => {
    const { db, start } = await setup();
    const interview = await start();
    expect(interview).toMatchObject({ status: 'draft', answers: {}, formTitle: 'Household survey', formVersion: 1 });
    expect(interview.id).toMatch(/^[0-9a-f-]{36}$/);

    // Half done, even with a wrong answer: a draft keeps it as it is.
    expect(await saveAnswers(db, interview.id, { size: 'about four', water: null })).toBe(true);
    expect((await getInterview(db, interview.id))?.answers).toEqual({ size: 'about four', water: null });
    expect((await summary(db, ENO)).drafts.map((d) => d.id)).toEqual([interview.id]);
  });

  it('finishing checks the answers with the shared rules; nothing changes until they pass', async () => {
    const { db, start, finish } = await setup();
    const { id } = await start();
    await saveAnswers(db, id, { size: 'about four', notes: '' });

    const refused = await finish(id);
    expect(refused.ok).toBe(false);
    const codes = refused.ok ? [] : refused.errors.map((e) => [e.questionId, e.code]);
    expect(codes).toEqual([
      ['size', 'invalid_type'],
      ['water', 'required'],
    ]);
    expect((await getInterview(db, id))?.status).toBe('draft');

    await saveAnswers(db, id, good);
    const done = await finish(id);
    expect(done.ok).toBe(true);
    const saved = await getInterview(db, id);
    expect(saved).toMatchObject({ status: 'queued', id });
    // Sent as real answers only: trimmed, blanks left out.
    expect(saved?.answers).toEqual({ size: 4, water: 'tap', notes: 'Friendly' });
    expect(saved?.finishedAt).toBeTruthy();

    // Finished: no more changes or deleting (it waits to be sent).
    expect(await saveAnswers(db, id, { size: 9 })).toBe(false);
    expect(await deleteInterview(db, id)).toBe(false);
    expect((await finish(id)).ok).toBe(false);
  });

  it('drafts can be deleted', async () => {
    const { db, start } = await setup();
    const { id } = await start();
    expect(await deleteInterview(db, id)).toBe(true);
    expect(await getInterview(db, id)).toBeNull();
  });

  it("each account sees only its own interviews; others' unsent ones are counted", async () => {
    const { db, start, finish } = await setup();
    const mine = await start(ENO);
    const theirs = await start(ADA);
    await saveAnswers(db, theirs.id, good);
    await finish(theirs.id);

    const eno = await summary(db, ENO);
    expect(eno.drafts.map((d) => d.id)).toEqual([mine.id]);
    expect(eno.queued).toBe(0);
    expect(eno.otherAccounts).toBe(1);
    expect(await unsentCount(db, ADA)).toBe(1);
  });

  it('number boxes and dates', () => {
    expect(numberAnswer('12')).toBe(12);
    expect(numberAnswer(' -3 ')).toBe(-3);
    expect(numberAnswer('2,5')).toBe(2.5);
    expect(numberAnswer('')).toBeNull();
    expect(numberAnswer('2.')).toBe('2.'); // still typing: kept as typed
    expect(numberAnswer('four')).toBe('four'); // finishing will say "must be a number"
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('sending finished interviews', () => {
  /** A fake server: records batches, answers each item as told (default: created). */
  function server(answer: (item: UploadItem) => 'created' | 'duplicate' | 'rejected' = () => 'created') {
    const batchesSent: UploadItem[][] = [];
    const send = async (items: UploadItem[]): Promise<SyncSubmissionsResponseParsed> => {
      batchesSent.push(items);
      const results = items.map((item, index) => {
        const status = answer(item);
        return status === 'rejected'
          ? { index, id: item.id, status, errors: [{ questionId: 'water', code: 'invalid_choice', message: '"Main water source" has no choice "lake"' }] }
          : { index, id: item.id, status };
      });
      return { results, summary: { created: 0, duplicate: 0, rejected: 0 } };
    };
    return { send, batchesSent };
  }

  async function finished(n: number, ctx: Awaited<ReturnType<typeof setup>>, userId = ENO) {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const { id } = await ctx.start(userId);
      await saveAnswers(ctx.db, id, { ...good, size: i + 1 });
      // A second apart, so "oldest first" has a real order (a fast machine finishes several in one millisecond).
      await ctx.finish(id, randomUUID, new Date(Date.UTC(2026, 10, 24, 10, 0, i)));
      ids.push(id);
    }
    return ids;
  }

  it('sends what is waiting, with its id, form version and finish time; marks it sent', async () => {
    const ctx = await setup();
    const [id] = await finished(1, ctx);
    await ctx.start(); // a draft is not sent
    const s = server();

    expect(await uploadQueued(ctx.db, ENO, s.send)).toEqual({ sent: 1, rejected: 0, remaining: 0, sessionEnded: false });
    const interview = await getInterview(ctx.db, id!);
    expect(s.batchesSent).toEqual([
      [{ id, formVersionId: ctx.version.versionId, answers: { size: 1, water: 'tap', notes: 'Friendly' }, collectedAt: interview!.finishedAt }],
    ]);
    expect(interview).toMatchObject({ status: 'sent' });
    expect(interview?.sentAt).toBeTruthy();

    // Nothing left: a second run sends nothing.
    await uploadQueued(ctx.db, ENO, s.send);
    expect(s.batchesSent).toHaveLength(1);
    expect(await summary(ctx.db, ENO)).toMatchObject({ queued: 0, sent: 1 });
  });

  it("a 'duplicate' answer means the server already has it: sent", async () => {
    const ctx = await setup();
    await finished(1, ctx);
    expect(await uploadQueued(ctx.db, ENO, server(() => 'duplicate').send)).toMatchObject({ sent: 1 });
  });

  it('only sends the signed-in account’s interviews', async () => {
    const ctx = await setup();
    await finished(1, ctx, ADA);
    const s = server();
    await uploadQueued(ctx.db, ENO, s.send);
    expect(s.batchesSent).toEqual([]);
  });

  it('a refused interview keeps its reasons, can be fixed, and is sent again', async () => {
    const ctx = await setup();
    const [id] = await finished(1, ctx);
    expect(await uploadQueued(ctx.db, ENO, server(() => 'rejected').send)).toMatchObject({ sent: 0, rejected: 1 });

    const refused = await getInterview(ctx.db, id!);
    expect(refused).toMatchObject({ status: 'rejected', problems: [{ code: 'invalid_choice' }] });
    expect((await summary(ctx.db, ENO)).rejected.map((r) => r.id)).toEqual([id]);

    // Fixable: change, finish again (same id: the server stored nothing), send.
    expect(await saveAnswers(ctx.db, id!, { ...good, water: 'well' })).toBe(true);
    const again = await ctx.finish(id!);
    expect(again.ok && again.interview.id).toBe(id);
    expect(await uploadQueued(ctx.db, ENO, server().send)).toMatchObject({ sent: 1 });
  });

  it('an id the server already holds with other content is sent again under a new id', async () => {
    const ctx = await setup();
    const [id] = await finished(1, ctx);
    await ctx.db.runAsync(
      "UPDATE interviews SET status = 'rejected', problems = ? WHERE id = ?",
      JSON.stringify([{ questionId: null, code: 'id_conflict', message: 'already stored' }]),
      id!,
    );
    const again = await ctx.finish(id!, () => 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE');
    expect(again.ok && again.interview.id).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    expect(await getInterview(ctx.db, id!)).toBeNull();
  });

  it('offline: nothing is lost, and the next try sends the rest (same ids)', async () => {
    const ctx = await setup();
    const ids = await finished(3, ctx);
    const offline = async (): Promise<never> => {
      throw new OfflineError(SERVER, new Error('no signal'));
    };
    await expect(uploadQueued(ctx.db, ENO, offline)).rejects.toThrow(OfflineError);
    expect((await summary(ctx.db, ENO)).queued).toBe(3);

    const s = server();
    await uploadQueued(ctx.db, ENO, s.send);
    expect(s.batchesSent.flat().map((i) => i.id)).toEqual(ids); // oldest first
  });

  it('stops when the session has ended; what is left stays waiting', async () => {
    const ctx = await setup();
    await finished(2, ctx);
    expect(await uploadQueued(ctx.db, ENO, async () => null)).toEqual({ sent: 0, rejected: 0, remaining: 2, sessionEnded: true });
    expect((await summary(ctx.db, ENO)).queued).toBe(2);
  });

  it('a batch the server finds too large is split; one too large alone is marked and does not block the rest', async () => {
    const ctx = await setup();
    const [a, big, c] = await finished(3, ctx);
    const s = server();
    const sizes: number[] = [];
    // This server refuses (413) any batch holding the big one.
    const result = await uploadQueued(ctx.db, ENO, async (items) => {
      sizes.push(items.length);
      if (items.some((i) => i.id === big)) throw new ServerError('Payload Too Large', 413);
      return s.send(items);
    });
    expect(sizes).toEqual([3, 2, 1, 1, 1]); // 3 -> [2, 1]; 2 -> [1, 1]
    expect(result).toEqual({ sent: 2, rejected: 1, remaining: 0, sessionEnded: false });
    expect(await getInterview(ctx.db, big!)).toMatchObject({ status: 'rejected', problems: [{ code: 'too_large' }] });
    expect((await getInterview(ctx.db, a!))?.status).toBe('sent');
    expect((await getInterview(ctx.db, c!))?.status).toBe('sent');
  });

  it('splits into batches by count and by size (UTF-8 bytes)', () => {
    const item = (text: string): UploadItem => ({ id: randomUUID(), formVersionId: randomUUID(), answers: { notes: text }, collectedAt: '2026-11-24T10:00:00.000Z' });
    expect(batches(Array.from({ length: 250 }, () => item('x'))).map((b) => b.length)).toEqual([100, 100, 50]);

    const size = utf8Length(JSON.stringify(item('a'.repeat(100)))) + 1;
    expect(batches([item('a'.repeat(100)), item('a'.repeat(100)), item('a'.repeat(100))], size * 2).map((b) => b.length)).toEqual([2, 1]);
    expect(batches([item('a'.repeat(1000))], 10).map((b) => b.length)).toEqual([1]); // too big alone: still sent alone

    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('€')).toBe(3);
    expect(utf8Length('😀')).toBe(4);
  });

  it('forgets sent interviews after 30 days (the server has them)', async () => {
    const ctx = await setup();
    await finished(2, ctx);
    await uploadQueued(ctx.db, ENO, server().send, () => new Date('2026-10-01T00:00:00Z'));
    const [kept] = await finished(1, ctx);
    await uploadQueued(ctx.db, ENO, server().send, () => new Date('2026-11-20T00:00:00Z'));
    expect(await forgetOldSent(ctx.db, new Date('2026-11-24T00:00:00Z'))).toBe(2);
    expect(await summary(ctx.db, ENO)).toMatchObject({ sent: 1 });
    expect(await getInterview(ctx.db, kept!)).not.toBeNull();
  });
});

describe('switching server keeps unsent work', () => {
  it("hides the old server's forms, but keeps the ones an unsent interview needs", async () => {
    const ctx = await setup();
    const unused = syncVersion('Unused form');
    await saveVersions(ctx.db, [unused], SERVER);
    const { id } = await ctx.start();

    await switchServer(ctx.db, 'https://other.example.org');
    expect(await listForms(ctx.db)).toEqual([]); // the other server's forms only
    expect(await getVersion(ctx.db, ctx.version.versionId)).not.toBeNull(); // needed by the draft
    expect(await getVersion(ctx.db, unused.id)).toBeNull(); // not needed: gone
    expect((await getInterview(ctx.db, id))?.status).toBe('draft');

    // Back to the first server: its forms are listed again once downloaded.
    await switchServer(ctx.db, SERVER);
    const again = { ...syncVersion(), id: ctx.version.versionId, formId: ctx.version.formId };
    await saveVersions(ctx.db, [again], SERVER);
    await saveProjects(ctx.db, SERVER, [{ id: again.projectId, name: 'Back again', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 }]);
    expect((await listForms(ctx.db)).map((f) => f.versionId)).toEqual([ctx.version.versionId]);
  });

  it('upgrading an older phone database keeps its forms; the next sync fills in their project', async () => {
    const db = nodeSqlite();
    // A database from the previous app version (schema 1), with one form.
    await db.execAsync(`
      CREATE TABLE form_versions (id TEXT PRIMARY KEY NOT NULL, form_id TEXT NOT NULL, title TEXT NOT NULL,
        version INTEGER NOT NULL, definition TEXT NOT NULL, published_at TEXT NOT NULL, downloaded_at TEXT NOT NULL);
      CREATE INDEX form_versions_by_form ON form_versions (form_id, version);
      CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
      PRAGMA user_version = 1;
    `);
    const v = syncVersion('From before the update');
    await db.runAsync(
      'INSERT INTO form_versions VALUES (?, ?, ?, 1, ?, ?, ?)',
      v.id,
      v.formId,
      v.title,
      JSON.stringify(v.schemaJson),
      v.publishedAt,
      v.publishedAt,
    );
    await db.runAsync("INSERT INTO meta VALUES ('server_url', ?)", SERVER);

    await migrate(db);
    // Kept, but not listed until the server says which project it belongs to:
    // the upgrade resets the sync position, so the next sync sends it again.
    expect(await getVersion(db, v.id)).not.toBeNull();
    expect(await listForms(db)).toEqual([]);
    expect(await getMeta(db, 'forms_since')).toBeNull();

    const projectId = randomUUID();
    const result = await syncForms(db, SERVER, async (since) => {
      expect(since).toBeUndefined();
      return {
        serverTime: '2026-11-25T08:00:00.000Z',
        projects: [{ id: projectId, name: 'Default project', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 }],
        versions: [{ ...v, projectId }],
      };
    });
    expect(result.added).toBe(0); // already on the phone: only its project was filled in
    expect(result.forms.map((f) => [f.title, f.projectName])).toEqual([['From before the update', 'Default project']]);
  });
});
