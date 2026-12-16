import type { FormDefinition, RecordingMeta } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import type { LocalFormVersion } from '../forms/form-store';

// Recorded interviews on this phone (Phase 6, one recording each since Phase 11).
//
// An interview follows a guide. Each question and follow-up is an "entry":
// the field worker's notes, whether it is done, and when it began in the
// interview's recording. Entries are saved as they change. While recording,
// the sound goes into files that can always be read back (src/recording); on
// Stop they become the finished recording listed here:
//
//   recording -> queued (finished) -> sent -> (each audio file) uploaded
//                                  \-> rejected (the server's reasons kept)
//
// The interview's details go first (small); its audio follows and is checked
// by the server against its size and SHA-256.

export interface RecordedEntry {
  key: string;
  /** The guide question asked, or null for a follow-up. */
  questionId: string | null;
  /** For a follow-up: the entry it follows up. */
  parentKey: string | null;
  /** For a follow-up: what was asked. */
  prompt: string | null;
  notes: string;
  /** When it began, in milliseconds from the start of the interview's recording. */
  startMs?: number | null;
  /** Ticked as done. (Stays on the phone.) */
  done?: boolean;
  /** Its time was set by moving on from the question before, not by choosing it. (Stays on the phone.) */
  auto?: boolean;
}

export interface LocalRecording {
  id: string;
  entryKey: string;
  uri: string;
  mimeType: string;
  durationMs: number;
  byteSize: number;
  sha256: string;
  /** Where it begins in the interview's recording; null: made by an older version of the app. */
  startMs: number | null;
  status: 'pending' | 'uploaded' | 'failed';
}

export interface RecordedInterview {
  id: string;
  participantId: string;
  formVersionId: string;
  guideTitle: string;
  status: 'recording' | 'queued' | 'sent' | 'rejected';
  startedAt: string;
  endedAt: string | null;
  entries: RecordedEntry[];
  problems: { code: string; message: string }[];
  /** 'recording': the recorder is running, or was when the app was cut off. */
  capture: 'idle' | 'recording';
}

interface Row {
  id: string;
  participant_id: string;
  form_version_id: string;
  guide_title: string;
  status: RecordedInterview['status'];
  started_at: string;
  ended_at: string | null;
  entries: string;
  problems: string | null;
  capture: RecordedInterview['capture'];
}

const parse = <T>(text: string | null, fallback: T): T => {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};

function toInterview(row: Row): RecordedInterview {
  return {
    id: row.id,
    participantId: row.participant_id,
    formVersionId: row.form_version_id,
    guideTitle: row.guide_title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    entries: parse<RecordedEntry[]>(row.entries, []),
    problems: parse(row.problems, []),
    capture: row.capture,
  };
}

/** The entry key for a guide question (stable, so its recordings stay attached). */
export const questionKey = (questionId: string) => `q-${questionId}`.slice(0, 64);

/** Starts an interview with one (empty) entry per guide question, in the guide's order. */
export async function startRecordedInterview(
  db: SqlDb,
  input: { userId: string; participantId: string; guide: LocalFormVersion; newId: () => string; now?: Date },
): Promise<RecordedInterview> {
  const id = input.newId().toLowerCase();
  const questions = (input.guide.definition as FormDefinition).questions;
  const entries: RecordedEntry[] = questions.map((q) => ({ key: questionKey(q.id), questionId: q.id, parentKey: null, prompt: null, notes: '' }));
  await db.runAsync(
    `INSERT INTO recorded_interviews (id, user_id, participant_id, form_version_id, guide_title, status, started_at, entries)
     VALUES (?, ?, ?, ?, ?, 'recording', ?, ?)`,
    id,
    input.userId,
    input.participantId,
    input.guide.versionId,
    input.guide.title,
    (input.now ?? new Date()).toISOString(),
    JSON.stringify(entries),
  );
  return (await getRecordedInterview(db, id))!;
}

export async function getRecordedInterview(db: SqlDb, id: string): Promise<RecordedInterview | null> {
  const row = await db.getFirstAsync<Row>('SELECT * FROM recorded_interviews WHERE id = ?', id);
  return row ? toInterview(row) : null;
}

/** A participant's interviews on this phone, newest first. */
export async function listRecordedInterviews(db: SqlDb, participantId: string): Promise<RecordedInterview[]> {
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM recorded_interviews WHERE participant_id = ? ORDER BY started_at DESC',
    participantId,
  );
  return rows.map(toInterview);
}

/** Saves the entries (notes typed, follow-ups added). Only while recording. */
export async function saveEntries(db: SqlDb, id: string, entries: RecordedEntry[]): Promise<boolean> {
  const { changes } = await db.runAsync(
    "UPDATE recorded_interviews SET entries = ? WHERE id = ? AND status = 'recording'",
    JSON.stringify(entries),
    id,
  );
  return changes > 0;
}

/** A follow-up to `parentKey`, placed after it (and after its earlier follow-ups). */
export function addFollowUp(entries: RecordedEntry[], parentKey: string, prompt: string, newKey: string): RecordedEntry[] {
  const followUp: RecordedEntry = { key: newKey, questionId: null, parentKey, prompt: prompt.trim(), notes: '', startMs: null };
  // After the parent and everything that already follows it up.
  const family = new Set([parentKey]);
  let insertAt = entries.findIndex((e) => e.key === parentKey) + 1;
  while (insertAt < entries.length && entries[insertAt]!.parentKey !== null && family.has(entries[insertAt]!.parentKey!)) {
    family.add(entries[insertAt]!.key);
    insertAt += 1;
  }
  return [...entries.slice(0, insertAt), followUp, ...entries.slice(insertAt)];
}

export type NewRecording = Omit<LocalRecording, 'status'> & { interviewId: string };

export async function addRecording(db: SqlDb, input: NewRecording): Promise<LocalRecording> {
  await db.runAsync(
    `INSERT INTO recordings (id, interview_id, entry_key, uri, mime_type, duration_ms, byte_size, sha256, start_ms, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    input.id,
    input.interviewId,
    input.entryKey,
    input.uri,
    input.mimeType,
    Math.max(0, Math.round(input.durationMs)),
    input.byteSize,
    input.sha256,
    input.startMs,
  );
  return { ...input, status: 'pending' };
}

/**
 * Deletes an unfinished interview's recording (a false start, or the person
 * no longer wants to be recorded), with every question's time. The notes stay.
 * Returns the files to delete.
 */
export async function deleteRecordings(db: SqlDb, interviewId: string): Promise<string[]> {
  const interview = await getRecordedInterview(db, interviewId);
  if (interview?.status !== 'recording') return [];
  const uris = [...(await listRecordings(db, interviewId)).map((r) => r.uri), ...(await listPieces(db, interviewId)).map((p) => p.uri)];
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM recordings WHERE interview_id = ?', interviewId);
    await db.runAsync('DELETE FROM recording_pieces WHERE interview_id = ?', interviewId);
    await db.runAsync(
      "UPDATE recorded_interviews SET capture = 'idle', entries = ? WHERE id = ?",
      JSON.stringify(interview.entries.map((e) => ({ ...e, startMs: null, auto: undefined }))),
      interviewId,
    );
  });
  return uris;
}

interface RecordingRow {
  id: string;
  entry_key: string;
  uri: string;
  mime_type: string;
  duration_ms: number;
  byte_size: number;
  sha256: string;
  start_ms: number | null;
  status: LocalRecording['status'];
}
const toRecording = (r: RecordingRow): LocalRecording => ({
  id: r.id,
  entryKey: r.entry_key,
  uri: r.uri,
  mimeType: r.mime_type,
  durationMs: r.duration_ms,
  byteSize: r.byte_size,
  sha256: r.sha256,
  startMs: r.start_ms,
  status: r.status,
});

export async function listRecordings(db: SqlDb, interviewId: string): Promise<LocalRecording[]> {
  const rows = await db.getAllAsync<RecordingRow>('SELECT * FROM recordings WHERE interview_id = ? ORDER BY start_ms IS NOT NULL, start_ms, rowid', interviewId);
  return rows.map(toRecording);
}

/**
 * Finishes the interview: guide questions with nothing (not ticked, no time,
 * no notes, no follow-up) are left out as not asked. Queued for sending.
 * 'recording': the recording must be stopped first. 'empty': there is nothing
 * at all to send.
 */
export async function finishRecordedInterview(db: SqlDb, id: string, now = new Date()): Promise<'finished' | 'recording' | 'empty'> {
  const interview = await getRecordedInterview(db, id);
  if (!interview || interview.status !== 'recording') return 'empty';
  if (interview.capture === 'recording') return 'recording';
  const recordings = await listRecordings(db, id);
  const recorded = new Set(recordings.map((r) => r.entryKey));
  const parents = new Set(interview.entries.flatMap((e) => (e.parentKey ? [e.parentKey] : [])));
  const kept = interview.entries.filter(
    (e) => e.parentKey !== null || e.done || e.notes.trim() !== '' || recorded.has(e.key) || parents.has(e.key) || e.startMs != null,
  );
  if (kept.length === 0) return 'empty';
  // Never before the start (a phone clock set back would make the server refuse it).
  const endedAt = now.getTime() < Date.parse(interview.startedAt) ? interview.startedAt : now.toISOString();
  await db.runAsync(
    "UPDATE recorded_interviews SET entries = ?, ended_at = ?, status = 'queued' WHERE id = ? AND status = 'recording'",
    JSON.stringify(kept),
    endedAt,
    id,
  );
  return 'finished';
}

/** Discards an interview still being recorded and everything recorded for it. Returns the files to delete. */
export async function discardRecordedInterview(db: SqlDb, id: string): Promise<string[]> {
  const uris = [...(await listRecordings(db, id)).map((r) => r.uri), ...(await listPieces(db, id)).map((p) => p.uri)];
  let removed = false;
  await db.withTransactionAsync(async () => {
    const { changes } = await db.runAsync("DELETE FROM recorded_interviews WHERE id = ? AND status = 'recording'", id);
    removed = changes > 0;
    if (!removed) return;
    await db.runAsync('DELETE FROM recordings WHERE interview_id = ?', id);
    await db.runAsync('DELETE FROM recording_pieces WHERE interview_id = ?', id);
  });
  return removed ? uris : [];
}

// --- While recording --------------------------------------------------------

/** A file the phone wrote between a start and a stop (or being cut off). */
export interface RecordingPiece {
  number: number;
  uri: string;
}

/** `saved`: its sound is in one of the interview's finished recordings. */
export type StoredPiece = RecordingPiece & { saved: boolean };

export async function listPieces(db: SqlDb, interviewId: string): Promise<StoredPiece[]> {
  const rows = await db.getAllAsync<RecordingPiece & { saved: number }>('SELECT number, uri, saved FROM recording_pieces WHERE interview_id = ? ORDER BY number', interviewId);
  return rows.map((row) => ({ ...row, saved: row.saved === 1 }));
}

/** Notes down, before the first sound is recorded, that the recorder runs and where its file is (null: it keeps none, the web build). */
export async function captureStarted(db: SqlDb, interviewId: string, piece: RecordingPiece | null): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (piece) await db.runAsync('INSERT INTO recording_pieces (interview_id, number, uri) VALUES (?, ?, ?)', interviewId, piece.number, piece.uri);
    await db.runAsync("UPDATE recorded_interviews SET capture = 'recording' WHERE id = ? AND status = 'recording'", interviewId);
  });
}

export async function captureStopped(db: SqlDb, interviewId: string): Promise<void> {
  await db.runAsync("UPDATE recorded_interviews SET capture = 'idle' WHERE id = ?", interviewId);
}

/** Interviews whose recording was cut off (the app or phone stopped while it ran), oldest first. */
export async function interruptedInterviews(db: SqlDb, userId: string): Promise<{ id: string; guideTitle: string; participantCode: string | null }[]> {
  return db.getAllAsync(
    `SELECT i.id, i.guide_title AS guideTitle, p.code AS participantCode
     FROM recorded_interviews i LEFT JOIN participants p ON p.id = i.participant_id
     WHERE i.user_id = ? AND i.status = 'recording' AND i.capture = 'recording' ORDER BY i.started_at`,
    userId,
  );
}

/** Interviews started and not finished, newest first. */
export async function openInterviews(db: SqlDb, userId: string): Promise<{ id: string; guideTitle: string; participantCode: string | null; startedAt: string }[]> {
  return db.getAllAsync(
    `SELECT i.id, i.guide_title AS guideTitle, p.code AS participantCode, i.started_at AS startedAt
     FROM recorded_interviews i LEFT JOIN participants p ON p.id = i.participant_id
     WHERE i.user_id = ? AND i.status = 'recording' ORDER BY i.started_at DESC`,
    userId,
  );
}

/**
 * Pieces no longer needed: their interview is finished, and the finished
 * recording holds their sound. Returns the files to delete. A piece that could
 * not be read is kept as long as the interview itself.
 */
export async function forgetPieces(db: SqlDb): Promise<string[]> {
  const done = "saved = 1 AND interview_id NOT IN (SELECT id FROM recorded_interviews WHERE status = 'recording')";
  const rows = await db.getAllAsync<{ uri: string }>(`SELECT uri FROM recording_pieces WHERE ${done}`);
  if (rows.length > 0) await db.runAsync(`DELETE FROM recording_pieces WHERE ${done}`);
  return rows.map((r) => r.uri);
}

/** The names of every sound file that belongs to an interview on this phone (of any account). */
export async function namedFiles(db: SqlDb): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ uri: string }>('SELECT uri FROM recordings UNION SELECT uri FROM recording_pieces');
  return new Set(rows.map((r) => r.uri.slice(r.uri.lastIndexOf('/') + 1)));
}

/**
 * The app's folder has another address than when the files were noted down (an
 * iPhone can move it when the app is updated): the same files, at the new one.
 */
export async function relocateFiles(db: SqlDb, folder: string): Promise<void> {
  const base = folder.endsWith('/') ? folder : `${folder}/`;
  for (const table of ['recordings', 'recording_pieces']) {
    const rows = await db.getAllAsync<{ uri: string }>(`SELECT uri FROM ${table}`);
    for (const { uri } of rows) {
      const inside = /\/((?:Audio|recordings)\/[^/]+)$/.exec(uri)?.[1];
      if (inside && !uri.startsWith(base)) await db.runAsync(`UPDATE ${table} SET uri = ? WHERE uri = ?`, base + inside, uri);
    }
  }
}

// --- Sending ---------------------------------------------------------------

/** Finished interviews to send (with their recordings' details), oldest first. */
export async function queuedRecordedInterviews(
  db: SqlDb,
  userId: string,
): Promise<{ id: string; participantId: string; formVersionId: string; startedAt: string; endedAt: string; entries: RecordedEntry[]; recordings: RecordingMeta[] }[]> {
  const rows = await db.getAllAsync<Row>(
    "SELECT * FROM recorded_interviews WHERE user_id = ? AND status = 'queued' ORDER BY ended_at, id",
    userId,
  );
  return Promise.all(
    rows.map(async (row) => {
      const i = toInterview(row);
      const recordings = await listRecordings(db, i.id);
      // Only a recording in several files says where each begins: for a single
      // one it is always 0, and servers before Phase 11 don't know the field.
      const several = recordings.length > 1 && recordings.every((r) => r.startMs !== null);
      return {
        id: i.id,
        participantId: i.participantId,
        formVersionId: i.formVersionId,
        startedAt: i.startedAt,
        endedAt: i.endedAt ?? i.startedAt,
        entries: i.entries.map(({ key, questionId, parentKey, prompt, notes, startMs }) => ({
          key, questionId, parentKey, prompt, notes, ...(startMs === undefined ? {} : { startMs }),
        })),
        recordings: recordings.map((r) => ({
          id: r.id,
          entryKey: r.entryKey,
          mimeType: r.mimeType as RecordingMeta['mimeType'],
          durationMs: r.durationMs,
          byteSize: r.byteSize,
          sha256: r.sha256,
          ...(several ? { startMs: r.startMs! } : {}),
        })),
      };
    }),
  );
}

export async function markRecordedInterview(
  db: SqlDb,
  id: string,
  result: { status: 'sent' } | { status: 'rejected'; problems: { code: string; message: string }[] },
): Promise<void> {
  await db.runAsync(
    "UPDATE recorded_interviews SET status = ?, problems = ? WHERE id = ? AND status = 'queued'",
    result.status,
    result.status === 'rejected' ? JSON.stringify(result.problems) : null,
    id,
  );
}

/** Audio files whose interview the server has, still to upload. */
export async function pendingRecordings(db: SqlDb, userId: string): Promise<LocalRecording[]> {
  const rows = await db.getAllAsync<RecordingRow>(
    `SELECT r.* FROM recordings r JOIN recorded_interviews i ON i.id = r.interview_id
     WHERE i.user_id = ? AND i.status = 'sent' AND r.status = 'pending' ORDER BY r.rowid`,
    userId,
  );
  return rows.map(toRecording);
}

export async function markRecording(db: SqlDb, id: string, status: 'uploaded' | 'failed'): Promise<void> {
  await db.runAsync("UPDATE recordings SET status = ? WHERE id = ? AND status = 'pending'", status, id);
}

/** Tries the audio files that could not be sent once more. */
export async function retryFailedRecordings(db: SqlDb, userId: string): Promise<void> {
  await db.runAsync(
    "UPDATE recordings SET status = 'pending' WHERE status = 'failed' AND interview_id IN (SELECT id FROM recorded_interviews WHERE user_id = ?)",
    userId,
  );
}

/** How long sent recorded interviews (and their audio files) stay on the phone. */
export const KEEP_RECORDED_DAYS = 30;

/**
 * Forgets recorded interviews the server has had for KEEP_RECORDED_DAYS,
 * with every audio file uploaded. Returns the files to delete. (Ones with a
 * file the server refused are kept, so nothing is lost without notice.)
 */
export async function forgetOldRecorded(db: SqlDb, now = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - KEEP_RECORDED_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const old = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM recorded_interviews i WHERE status = 'sent' AND ended_at < ?
     AND NOT EXISTS (SELECT 1 FROM recordings r WHERE r.interview_id = i.id AND r.status <> 'uploaded')`,
    cutoff,
  );
  const uris: string[] = [];
  await db.withTransactionAsync(async () => {
    for (const { id } of old) {
      uris.push(...(await listRecordings(db, id)).map((r) => r.uri), ...(await listPieces(db, id)).map((p) => p.uri));
      await db.runAsync('DELETE FROM recording_pieces WHERE interview_id = ?', id);
      await db.runAsync('DELETE FROM recordings WHERE interview_id = ?', id);
      await db.runAsync('DELETE FROM recorded_interviews WHERE id = ?', id);
    }
  });
  return uris;
}

/** Counts for the home screen. */
export async function recordedSummary(
  db: SqlDb,
  userId: string,
): Promise<{ inProgress: number; waiting: number; audioWaiting: number; audioFailed: number; rejected: number }> {
  const one = async (sql: string) => (await db.getFirstAsync<{ n: number }>(sql, userId))?.n ?? 0;
  return {
    inProgress: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'recording'"),
    waiting: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'queued'"),
    rejected: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'rejected'"),
    audioWaiting: await one(
      "SELECT COUNT(*) AS n FROM recordings r JOIN recorded_interviews i ON i.id = r.interview_id WHERE i.user_id = ? AND i.status IN ('queued', 'sent') AND r.status = 'pending'",
    ),
    audioFailed: await one(
      "SELECT COUNT(*) AS n FROM recordings r JOIN recorded_interviews i ON i.id = r.interview_id WHERE i.user_id = ? AND r.status = 'failed'",
    ),
  };
}
