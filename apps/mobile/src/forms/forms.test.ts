import { randomUUID } from 'node:crypto';
import type { SyncFormsResponse, SyncFormVersion } from '@fieldnotes/shared';
import { describe, expect, it } from 'vitest';
import { nodeSqlite } from '../db/node-sqlite';
import { migrate, SCHEMA_VERSION } from '../db/sql';
import { getMeta, getVersion, listForms, listProjects, saveProjects, saveVersions, switchServer } from './form-store';
import { lastFormsSync, syncForms } from './sync-forms';

const SERVER = 'http://192.168.1.20:3001';
const PROJECT = randomUUID();

function version(formId: string, n: number, title = 'Water survey'): SyncFormVersion {
  return {
    id: randomUUID(),
    formId,
    projectId: PROJECT,
    kind: 'SURVEY' as const,
    title,
    version: n,
    schemaJson: {
      questions: Array.from({ length: n + 1 }, (_, i) => ({
        id: `q${i}`,
        type: 'short_text' as const,
        label: `Question ${i}`,
        required: false,
      })),
    },
    publishedAt: new Date(Date.UTC(2026, 10, n)).toISOString(),
  };
}

async function freshDb() {
  const db = nodeSqlite();
  await migrate(db);
  return db;
}

describe('the database on the phone', () => {
  it('is set up once and recorded with its schema version', async () => {
    const db = await freshDb();
    await migrate(db); // running again changes nothing
    expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
  });

  it('refuses a database from a newer version of the app', async () => {
    const db = nodeSqlite();
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    await expect(migrate(db)).rejects.toThrow('newer version of the app');
  });
});

describe('stored forms', () => {
  it('stores each version once, and lists each form at its latest version', async () => {
    const db = await freshDb();
    const water = randomUUID();
    const health = randomUUID();
    const w1 = version(water, 1);
    const w2 = version(water, 2);
    const h1 = version(health, 1, 'Health check');

    await switchServer(db, SERVER);
    await saveProjects(db, SERVER, [{ id: PROJECT, name: 'Test project', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 }]);
    expect(await saveVersions(db, [w1, h1], SERVER)).toBe(2);
    expect(await saveVersions(db, [w1, w2], SERVER)).toBe(1); // w1 again: not stored twice

    expect(await listForms(db)).toEqual([
      expect.objectContaining({ title: 'Health check', version: 1, questionCount: 2 }),
      expect.objectContaining({ title: 'Water survey', version: 2, versionId: w2.id, questionCount: 3 }),
    ]);
    // Older versions stay (an interview may have been started on one).
    expect((await getVersion(db, w1.id))?.definition).toEqual(w1.schemaJson);
    expect(await getVersion(db, randomUUID())).toBeNull();
  });
});

describe('syncing forms', () => {
  /** A fake server: answers with what it is given, and remembers what it was asked. */
  function server(...answers: Omit<SyncFormsResponse, 'projects'>[]) {
    const asked: (string | undefined)[] = [];
    return {
      asked,
      fetch: async (since: string | undefined) => {
        asked.push(since);
        const answer = answers.shift();
        if (!answer) throw new Error('no more answers');
        return { projects: [{ id: PROJECT, name: 'Test project', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 }], ...answer };
      },
    };
  }

  it("asks only for what's new since the server's last answer", async () => {
    const db = await freshDb();
    const form = randomUUID();
    const v1 = version(form, 1);
    const v2 = version(form, 2);
    const s = server(
      { serverTime: '2026-11-24T08:00:00.000Z', versions: [v1] },
      // The server may send v1 again (its overlap window): no duplicate.
      { serverTime: '2026-11-24T09:00:00.000Z', versions: [v1, v2] },
    );

    const first = await syncForms(db, SERVER, s.fetch);
    expect(first).toMatchObject({ added: 1, syncedAt: '2026-11-24T08:00:00.000Z' });
    const second = await syncForms(db, SERVER, s.fetch);
    expect(second.added).toBe(1);
    expect(second.forms).toEqual([expect.objectContaining({ version: 2 })]);

    // The first sync asks for everything; the next one from the server's own time.
    expect(s.asked).toEqual([undefined, '2026-11-24T08:00:00.000Z']);
    expect(await lastFormsSync(db)).toBe('2026-11-24T09:00:00.000Z');
  });

  it('a failed sync keeps the forms and the position, so the next one asks again', async () => {
    const db = await freshDb();
    const v1 = version(randomUUID(), 1);
    const s = server({ serverTime: '2026-11-24T08:00:00.000Z', versions: [v1] });
    await syncForms(db, SERVER, s.fetch);

    const offline = async () => {
      throw new Error('no signal');
    };
    await expect(syncForms(db, SERVER, offline)).rejects.toThrow('no signal');
    expect(await listForms(db)).toHaveLength(1);
    expect(await getMeta(db, 'forms_since')).toBe('2026-11-24T08:00:00.000Z');
  });

  it("another server's forms are cleared, never mixed in", async () => {
    const db = await freshDb();
    const a = server({ serverTime: '2026-11-24T08:00:00.000Z', versions: [version(randomUUID(), 1, 'From A')] });
    await syncForms(db, SERVER, a.fetch);

    const b = server({ serverTime: '2026-11-24T08:05:00.000Z', versions: [version(randomUUID(), 1, 'From B')] });
    const result = await syncForms(db, 'https://other.example.org', b.fetch);
    expect(result.forms.map((f) => f.title)).toEqual(['From B']);
    expect(b.asked).toEqual([undefined]); // from the start: B never saw A's position
  });
});

describe('projects on the phone', () => {
  const withProject = (projectId: string, title: string) => ({ ...version(randomUUID(), 1, title), projectId });

  it('lists forms by project; one account can be in several, with a different role in each', async () => {
    const db = await freshDb();
    const water = randomUUID();
    const health = randomUUID();
    await syncForms(db, SERVER, async () => ({
      serverTime: '2026-11-24T08:00:00.000Z',
      projects: [
        { id: water, name: 'Water study', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 },
        { id: health, name: 'Health check', role: 'OWNER' as const, participantPrefix: null, lastParticipantNumber: 0 },
      ],
      versions: [withProject(water, 'Taps'), withProject(health, 'Clinic visit'), withProject(water, 'Wells')],
    }));
    const forms = await listForms(db);
    expect(forms.map((f) => [f.projectName, f.projectRole, f.title])).toEqual([
      ['Health check', 'OWNER', 'Clinic visit'],
      ['Water study', 'COLLECTOR', 'Taps'],
      ['Water study', 'COLLECTOR', 'Wells'],
    ]);
    expect((await listProjects(db)).map((p) => p.name)).toEqual(['Health check', 'Water study']);
  });

  it("a project the account left (or was removed from) disappears with its forms", async () => {
    const db = await freshDb();
    const stay = randomUUID();
    const leave = randomUUID();
    await syncForms(db, SERVER, async () => ({
      serverTime: '2026-11-24T08:00:00.000Z',
      projects: [
        { id: stay, name: 'Staying', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 },
        { id: leave, name: 'Leaving', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 },
      ],
      versions: [withProject(stay, 'Kept'), withProject(leave, 'Gone')],
    }));
    const after = await syncForms(db, SERVER, async () => ({
      serverTime: '2026-11-24T09:00:00.000Z',
      projects: [{ id: stay, name: 'Staying', role: 'COLLECTOR' as const, participantPrefix: null, lastParticipantNumber: 0 }],
      versions: [],
    }));
    expect(after.forms.map((f) => f.title)).toEqual(['Kept']);
    expect(after.projects.map((p) => p.name)).toEqual(['Staying']);
  });
});
