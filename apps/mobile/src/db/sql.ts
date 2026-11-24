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
