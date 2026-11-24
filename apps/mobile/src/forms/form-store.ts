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
        `INSERT INTO form_versions (id, form_id, title, version, definition, published_at, downloaded_at, server_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
        v.id,
        v.formId,
        v.title,
        v.version,
        JSON.stringify(v.schemaJson),
        v.publishedAt,
        now.toISOString(),
        serverUrl,
      );
      added += changes;
      if (changes === 0) {
        await db.runAsync('UPDATE form_versions SET server_url = ? WHERE id = ? AND server_url <> ?', serverUrl, v.id, serverUrl);
      }
    }
  });
  return added;
}

/** The current server's forms, each once at its latest version; alphabetical. */
export async function listForms(db: SqlDb): Promise<LocalForm[]> {
  const rows = await db.getAllAsync<Row>(
    `SELECT v.* FROM form_versions v
     WHERE v.server_url = (SELECT value FROM meta WHERE key = 'server_url')
       AND v.version = (SELECT MAX(version) FROM form_versions w
                        WHERE w.form_id = v.form_id AND w.server_url = v.server_url)
     ORDER BY v.title COLLATE NOCASE, v.form_id`,
  );
  return rows.map(toLocal).map(({ definition: _definition, ...form }) => form);
}

/** Any version on the phone, by id (also one an unsent interview still needs). */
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
    await db.runAsync('DELETE FROM meta');
    await db.runAsync("INSERT INTO meta (key, value) VALUES ('server_url', ?)", serverUrl);
  });
  return current !== null;
}
