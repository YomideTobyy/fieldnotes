import { storedFormDefinitionSchema, type StoredFormDefinition, type SyncFormVersion } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';

// The forms kept on the phone, so they can be opened with no signal.

/** One form as the list shows it: its latest downloaded version. */
export interface LocalForm {
  formId: string;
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
    title: row.title,
    versionId: row.id,
    version: row.version,
    questionCount: definition.questions.length,
    publishedAt: row.published_at,
    definition,
  };
}

/**
 * Stores downloaded versions. Published versions never change, and the server
 * may send one again (see SYNC_OVERLAP_MS), so a version already here is kept
 * as it is. Returns how many were new.
 */
export async function saveVersions(db: SqlDb, versions: SyncFormVersion[], now = new Date()): Promise<number> {
  let added = 0;
  await db.withTransactionAsync(async () => {
    for (const v of versions) {
      const { changes } = await db.runAsync(
        `INSERT INTO form_versions (id, form_id, title, version, definition, published_at, downloaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
        v.id,
        v.formId,
        v.title,
        v.version,
        JSON.stringify(v.schemaJson),
        v.publishedAt,
        now.toISOString(),
      );
      added += changes;
    }
  });
  return added;
}

/** Each form once, at its latest version; alphabetical. */
export async function listForms(db: SqlDb): Promise<LocalForm[]> {
  const rows = await db.getAllAsync<Row>(
    `SELECT v.* FROM form_versions v
     WHERE v.version = (SELECT MAX(version) FROM form_versions w WHERE w.form_id = v.form_id)
     ORDER BY v.title COLLATE NOCASE, v.form_id`,
  );
  return rows.map(toLocal).map(({ definition: _definition, ...form }) => form);
}

export async function getVersion(db: SqlDb, versionId: string): Promise<LocalFormVersion | null> {
  const row = await db.getFirstAsync<Row>('SELECT * FROM form_versions WHERE id = ?', versionId);
  return row ? toLocal(row) : null;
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
 * different server, the old server's forms (and its sync position) go, so the
 * two never mix.
 */
export async function switchServer(db: SqlDb, serverUrl: string): Promise<boolean> {
  const current = await getMeta(db, 'server_url');
  if (current === serverUrl) return false;
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM form_versions');
    await db.runAsync('DELETE FROM meta');
    await db.runAsync("INSERT INTO meta (key, value) VALUES ('server_url', ?)", serverUrl);
  });
  return current !== null;
}
