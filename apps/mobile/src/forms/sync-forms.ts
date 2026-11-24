import type { SyncFormsResponse } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import { getMeta, listForms, listProjects, saveProjects, saveVersions, setMeta, switchServer, type LocalForm, type LocalProject } from './form-store';

export interface FormsSyncResult {
  /** Versions this phone didn't have before. */
  added: number;
  forms: LocalForm[];
  /** The account's projects on this server, now. */
  projects: LocalProject[];
  /** When the server answered (its own clock). */
  syncedAt: string;
}

/**
 * Downloads what was published since the last time, and stores it.
 *
 * `since` is the server's own time from the previous answer (never the
 * phone's clock, which may be wrong), so nothing is missed or downloaded in
 * full again. The position only moves forward after the new versions are
 * stored: if anything fails, the next sync simply asks again.
 */
export async function syncForms(
  db: SqlDb,
  serverUrl: string,
  fetchSince: (since: string | undefined) => Promise<SyncFormsResponse>,
): Promise<FormsSyncResult> {
  await switchServer(db, serverUrl);
  const since = (await getMeta(db, 'forms_since')) ?? undefined;
  const response = await fetchSince(since);
  const added = await saveVersions(db, response.versions, serverUrl);
  await saveProjects(db, serverUrl, response.projects);
  await setMeta(db, 'forms_since', response.serverTime);
  await setMeta(db, 'forms_synced_at', response.serverTime);
  return { added, forms: await listForms(db), projects: await listProjects(db), syncedAt: response.serverTime };
}

/** When the forms were last brought up to date (the server's time), or null. */
export function lastFormsSync(db: SqlDb): Promise<string | null> {
  return getMeta(db, 'forms_synced_at');
}
