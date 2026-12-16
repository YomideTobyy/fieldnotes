import { t } from '../i18n';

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
 * The same database, with its transactions run one after another.
 *
 * The app has one connection, and several things write at once (downloading
 * forms, restoring participants, sending). Two transactions started together
 * on one connection trip over each other: the second "BEGIN" fails, or one's
 * "COMMIT" finds the other already ended it ("cannot commit - no transaction
 * is active"). Queued, each waits for the one before. (A transaction must
 * never start another inside itself: it would wait for itself forever.)
 */
export function oneTransactionAtATime(db: SqlDb): SqlDb {
  let last: Promise<unknown> = Promise.resolve();
  return {
    execAsync: (sql) => db.execAsync(sql),
    runAsync: (sql, ...params) => db.runAsync(sql, ...params),
    getFirstAsync: (sql, ...params) => db.getFirstAsync(sql, ...params),
    getAllAsync: (sql, ...params) => db.getAllAsync(sql, ...params),
    withTransactionAsync(work) {
      const run = last.then(() => db.withTransactionAsync(work));
      last = run.catch(() => undefined);
      return run;
    },
  };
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
  // 4: participants (with consent) and recorded interviews (Phase 6).
  // (The "interviews" table above holds filled-in SURVEYS, a name from
  // Phase 4. Recorded interviews are "recorded_interviews".) The sync
  // position is reset once more, so every form learns its kind.
  `
  ALTER TABLE form_versions ADD COLUMN kind TEXT NOT NULL DEFAULT 'SURVEY';
  ALTER TABLE projects ADD COLUMN participant_prefix TEXT;
  ALTER TABLE projects ADD COLUMN last_participant_number INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE interviews ADD COLUMN participant_id TEXT;
  CREATE TABLE participants (
    id                TEXT PRIMARY KEY NOT NULL,   -- made here; the participant's id on the server
    server_url        TEXT NOT NULL,
    user_id           TEXT NOT NULL,               -- the field worker who added them
    project_id        TEXT NOT NULL,
    code              TEXT NOT NULL,               -- "TO-001"
    consent_date      TEXT NOT NULL,               -- YYYY-MM-DD
    recording_consent INTEGER NOT NULL,            -- 1: agreed to be recorded
    consent_note      TEXT,
    created_at        TEXT NOT NULL,
    status            TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'rejected')),
    problems          TEXT
  );
  CREATE UNIQUE INDEX participants_by_code ON participants (server_url, project_id, code);
  CREATE TABLE recorded_interviews (
    id              TEXT PRIMARY KEY NOT NULL,
    user_id         TEXT NOT NULL,
    participant_id  TEXT NOT NULL,
    form_version_id TEXT NOT NULL,                 -- the interview guide version
    guide_title     TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('recording', 'queued', 'sent', 'rejected')),
    started_at      TEXT NOT NULL,
    ended_at        TEXT,
    entries         TEXT NOT NULL,                 -- JSON: the questions asked, follow-ups, notes
    problems        TEXT
  );
  CREATE TABLE recordings (
    id           TEXT PRIMARY KEY NOT NULL,
    interview_id TEXT NOT NULL,
    entry_key    TEXT NOT NULL,
    uri          TEXT NOT NULL,                    -- the audio file on this phone
    mime_type    TEXT NOT NULL,
    duration_ms  INTEGER NOT NULL,
    byte_size    INTEGER NOT NULL,
    sha256       TEXT NOT NULL,
    status       TEXT NOT NULL CHECK (status IN ('pending', 'uploaded', 'failed'))
  );
  CREATE INDEX recordings_by_interview ON recordings (interview_id);
  DELETE FROM meta WHERE key IN ('forms_since', 'forms_synced_at');
  `,
  // 5: one recording per interview (Phase 11). "capture" says whether the
  // recorder is running; if the app starts and finds 'recording' there, the
  // recording was cut off. The pieces are the files the phone writes while
  // recording (src/recording/adts.ts); "recordings" holds the finished ones.
  `
  ALTER TABLE recorded_interviews ADD COLUMN capture TEXT NOT NULL DEFAULT 'idle';
  ALTER TABLE recordings ADD COLUMN start_ms INTEGER;  -- where the file begins; NULL: from an older app
  CREATE TABLE recording_pieces (
    interview_id TEXT NOT NULL,
    number       INTEGER NOT NULL,
    uri          TEXT NOT NULL,
    saved        INTEGER NOT NULL DEFAULT 0,  -- 1: its sound is in a finished recording
    PRIMARY KEY (interview_id, number)
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDb): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(t('errors.newerDatabase'));
  }
  for (let next = current + 1; next <= SCHEMA_VERSION; next += 1) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[next - 1]!);
      await db.execAsync(`PRAGMA user_version = ${next}`);
    });
  }
}
