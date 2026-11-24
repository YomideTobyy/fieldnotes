// The phone's own database (SQLite). The app's storage code only uses this
// small interface: on the phone it is expo-sqlite's database; in tests,
// Node's built-in SQLite (see test-db.ts). So the same SQL runs in both.

export type SqlValue = string | number | null;

export interface SqlDb {
  /** Trusted, fixed SQL only (no values): table definitions, pragmas. */
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SqlValue[]): Promise<{ changes: number }>;
  getFirstAsync<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  withTransactionAsync(work: () => Promise<void>): Promise<void>;
}

/**
 * The tables, by schema version. PRAGMA user_version records how far a
 * phone's database has come; each step runs once, inside a transaction with
 * its version bump, so an app update never loses data. Never edit a step that
 * has shipped: add a new one.
 */
const MIGRATIONS: string[] = [
  // 1: downloaded form versions, and small notes about syncing.
  `
  CREATE TABLE form_versions (
    id            TEXT PRIMARY KEY NOT NULL,  -- the FormVersion id (sent with each interview)
    form_id       TEXT NOT NULL,
    title         TEXT NOT NULL,
    version       INTEGER NOT NULL,
    definition    TEXT NOT NULL,              -- the form definition, as JSON
    published_at  TEXT NOT NULL,
    downloaded_at TEXT NOT NULL
  );
  CREATE INDEX form_versions_by_form ON form_versions (form_id, version);
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  // 2: interviews filled in on this phone (drafts, waiting to send, sent), and
  // which server each downloaded form came from.
  `
  ALTER TABLE form_versions ADD COLUMN server_url TEXT NOT NULL DEFAULT '';
  UPDATE form_versions SET server_url = COALESCE((SELECT value FROM meta WHERE key = 'server_url'), '');
  CREATE TABLE interviews (
    id              TEXT PRIMARY KEY NOT NULL,  -- made on the phone; the submission id on the server
    user_id         TEXT NOT NULL,              -- who filled it in (only they can send it)
    form_version_id TEXT NOT NULL,
    form_title      TEXT NOT NULL,              -- copied, so lists work even without the form
    form_version    INTEGER NOT NULL,
    answers         TEXT NOT NULL,              -- JSON: { questionId: answer }
    status          TEXT NOT NULL CHECK (status IN ('draft', 'queued', 'sent', 'rejected')),
    started_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    finished_at     TEXT,                       -- when it was completed: sent as collectedAt
    sent_at         TEXT,
    problems        TEXT                        -- JSON: why the server refused it (status rejected)
  );
  CREATE INDEX interviews_by_user ON interviews (user_id, status, finished_at);
  `,
  // 3: research projects. Each form belongs to one; the projects this account
  // belongs to (and its role in each) come with every forms sync. The sync
  // position is reset, so the next update downloads every form once more and
  // fills in the project of forms downloaded before projects existed.
  `
  ALTER TABLE form_versions ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
  CREATE TABLE projects (
    server_url TEXT NOT NULL,
    id         TEXT NOT NULL,
    name       TEXT NOT NULL,
    role       TEXT NOT NULL,   -- OWNER (research lead) or COLLECTOR (field worker)
    PRIMARY KEY (server_url, id)
  );
  ALTER TABLE interviews ADD COLUMN project_name TEXT NOT NULL DEFAULT '';
  DELETE FROM meta WHERE key IN ('forms_since', 'forms_synced_at');
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDb): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) {
    throw new Error('This database was made by a newer version of the app.');
  }
  for (let next = current + 1; next <= SCHEMA_VERSION; next += 1) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[next - 1]!);
      await db.execAsync(`PRAGMA user_version = ${next}`);
    });
  }
}
