import {
  storedFormDefinitionSchema,
  type FormKind,
  type ProjectRole,
  type StoredFormDefinition,
  type SyncFormVersion,
  type SyncProject,
} from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';

// The forms kept on the phone, so they can be opened with no signal.

/** One form as the list shows it: its latest downloaded version. */
export interface LocalForm {
  formId: string;
  /** SURVEY (filled in) or INTERVIEW_GUIDE (asked in a recorded interview). */
  kind: FormKind;
  projectId: string;
  /** '' if the project is no longer one of the account's. */
  projectName: string;
  projectRole: ProjectRole | null;
  title: string;
  versionId: string;
  version: number;
  questionCount: number;
  publishedAt: string;
}

export interface LocalFormVersion extends LocalForm {
  definition: StoredFormDefinition;
}

interface Row {
  id: string;
  form_id: string;
  kind: FormKind;
  project_id: string;
  project_name: string | null;
  project_role: ProjectRole | null;
  title: string;
  version: number;
  definition: string;
  published_at: string;
}

function toLocal(row: Row): LocalFormVersion {
  // Stored by this app from a validated server answer; checked again, so a
  // damaged row can't crash a screen.
  const definition = storedFormDefinitionSchema.parse(JSON.parse(row.definition));
  return {
    formId: row.form_id,
    kind: row.kind === 'INTERVIEW_GUIDE' ? 'INTERVIEW_GUIDE' : 'SURVEY',
    projectId: row.project_id,
    projectName: row.project_name ?? '',
    projectRole: row.project_role,
    title: row.title,
    versionId: row.id,
    version: row.version,
    questionCount: definition.questions.length,
    publishedAt: row.published_at,
    definition,
  };
}

/**
 * Stores versions downloaded from `serverUrl`. Published versions never
 * change, and the server may send one again (see SYNC_OVERLAP_MS), so a
 * version already here keeps its content; only the server it belongs to is
 * updated (the same server may be reached at another address). Returns how
 * many were new.
 */
export async function saveVersions(
  db: SqlDb,
  versions: SyncFormVersion[],
  serverUrl: string,
  now = new Date(),
): Promise<number> {
  let added = 0;
  await db.withTransactionAsync(async () => {
    for (const v of versions) {
      const { changes } = await db.runAsync(
        `INSERT INTO form_versions (id, form_id, title, version, definition, published_at, downloaded_at, server_url, project_id, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
        v.id,
        v.formId,
        v.title,
        v.version,
        JSON.stringify(v.schemaJson),
        v.publishedAt,
        now.toISOString(),
        serverUrl,
        v.projectId,
        v.kind,
      );
      added += changes;
      if (changes === 0) {
        // Already here: only where it belongs (and its kind, unknown to older app versions) may change.
        await db.runAsync(
          'UPDATE form_versions SET server_url = ?, project_id = ?, kind = ? WHERE id = ? AND (server_url <> ? OR project_id <> ? OR kind <> ?)',
          serverUrl,
          v.projectId,
          v.kind,
          v.id,
          serverUrl,
          v.projectId,
          v.kind,
        );
      }
    }
  });
  return added;
}

/**
 * The current server's forms, of the projects this account belongs to, each
 * once at its latest version; by project, then title.
 */
export async function listForms(db: SqlDb): Promise<LocalForm[]> {
  const rows = await db.getAllAsync<Row>(
    `SELECT v.*, p.name AS project_name, p.role AS project_role FROM form_versions v
     JOIN projects p ON p.id = v.project_id AND p.server_url = v.server_url
     WHERE v.server_url = (SELECT value FROM meta WHERE key = 'server_url')
       AND v.version = (SELECT MAX(version) FROM form_versions w
                        WHERE w.form_id = v.form_id AND w.server_url = v.server_url)
     ORDER BY p.name COLLATE NOCASE, p.id, v.title COLLATE NOCASE, v.form_id`,
  );
  return rows.map(toLocal).map(({ definition: _definition, ...form }) => form);
}

/** Any version on the phone, by id (also one an unsent interview still needs). */
export async function getVersion(db: SqlDb, versionId: string): Promise<LocalFormVersion | null> {
  const row = await db.getFirstAsync<Row>(
    `SELECT v.*, p.name AS project_name, p.role AS project_role FROM form_versions v
     LEFT JOIN projects p ON p.id = v.project_id AND p.server_url = v.server_url
     WHERE v.id = ?`,
    versionId,
  );
  return row ? toLocal(row) : null;
}

// --- The account's projects ---------------------------------------------------

export interface LocalProject {
  id: string;
  name: string;
  role: ProjectRole;
  /** This account's participant prefix here ("TO"), or null: it can't add participants yet. */
  participantPrefix: string | null;
  /** The highest participant number the server knows for that prefix. */
  lastParticipantNumber: number;
}

/**
 * Replaces the list of this account's projects on `serverUrl` (every forms sync
 * brings the full list). Forms of a project that's gone from it stop being
 * listed; they stay on the phone while an unsent interview needs them.
 */
export async function saveProjects(db: SqlDb, serverUrl: string, projects: SyncProject[]): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM projects WHERE server_url = ?', serverUrl);
    for (const p of projects) {
      await db.runAsync(
        'INSERT INTO projects (server_url, id, name, role, participant_prefix, last_participant_number) VALUES (?, ?, ?, ?, ?, ?)',
        serverUrl,
        p.id,
        p.name,
        p.role,
        p.participantPrefix,
        p.lastParticipantNumber,
      );
    }
  });
}

/** The current server's projects for this account, alphabetical. */
export async function listProjects(db: SqlDb): Promise<LocalProject[]> {
  return db.getAllAsync<LocalProject>(
    `SELECT id, name, role, participant_prefix AS "participantPrefix", last_participant_number AS "lastParticipantNumber" FROM projects
     WHERE server_url = (SELECT value FROM meta WHERE key = 'server_url')
     ORDER BY name COLLATE NOCASE, id`,
  );
}

// --- Small notes about syncing ------------------------------------------------

export async function getMeta(db: SqlDb, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}

export async function setMeta(db: SqlDb, key: string, value: string): Promise<void> {
  await db.runAsync(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
}

/**
 * Forms belong to the server they came from. If the phone now talks to a
 * different server, the old server's forms leave the list and its sync
 * position is forgotten, so the two never mix. Versions that an interview
 * not yet sent still needs are kept (hidden), so no work is lost.
 */
export async function switchServer(db: SqlDb, serverUrl: string): Promise<boolean> {
  const current = await getMeta(db, 'server_url');
  if (current === serverUrl) return false;
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `DELETE FROM form_versions
       WHERE server_url <> ?
         AND id NOT IN (SELECT form_version_id FROM interviews WHERE status <> 'sent')`,
      serverUrl,
    );
    await db.runAsync('DELETE FROM projects WHERE server_url <> ?', serverUrl);
    await db.runAsync('DELETE FROM meta');
    await db.runAsync("INSERT INTO meta (key, value) VALUES ('server_url', ?)", serverUrl);
  });
  return current !== null;
}
