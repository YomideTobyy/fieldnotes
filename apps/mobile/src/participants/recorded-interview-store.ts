import type { FormDefinition, RecordingMeta } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import type { LocalFormVersion } from '../forms/form-store';

// Recorded interviews on this phone (Phase 6).
//
// An interview follows a guide, one question at a time. Each question and
// follow-up is an "entry" with the field worker's notes and its first audio
// position. Entries save as they change. The continuous audio file is saved
// when stopped; closing the app while it is recording may lose that file:
//
//   recording -> queued (finished) -> sent -> (each audio file) uploaded
//                                  \-> rejected (the server's reasons kept)
//
// The interview's details go first (small); its single audio file follows and
// is checked by the server against its size and SHA-256.

export interface RecordedEntry {
  key: string;
  /** The guide question asked, or null for a follow-up. */
  questionId: string | null;
  /** For a follow-up: the entry it follows up. */
  parentKey: string | null;
  /** For a follow-up: what was asked. */
  prompt: string | null;
  notes: string;
  /** First time this entry was shown during recording, in audio milliseconds. */
  startMs?: number | null;
}

export interface LocalRecording {
  id: string;
  entryKey: string;
  uri: string;
  mimeType: string;
  durationMs: number;
  byteSize: number;
  sha256: string;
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

/** Stores the first audio position at which a question or follow-up is shown. */
export async function markEntryShown(db: SqlDb, id: string, key: string, startMs: number): Promise<boolean> {
  const interview = await getRecordedInterview(db, id);
  if (!interview || interview.status !== 'recording') return false;
  const entry = interview.entries.find((item) => item.key === key);
  if (!entry || entry.startMs != null) return false;
  return saveEntries(db, id, interview.entries.map((item) => (item.key === key ? { ...item, startMs: Math.max(0, Math.trunc(startMs)) } : item)));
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

export async function addRecording(
  db: SqlDb,
  input: Omit<LocalRecording, 'id' | 'status'> & { interviewId: string; newId: () => string },
): Promise<LocalRecording> {
  const id = input.newId().toLowerCase();
  await db.runAsync(
    `INSERT INTO recordings (id, interview_id, entry_key, uri, mime_type, duration_ms, byte_size, sha256, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    id,
    input.interviewId,
    input.entryKey,
    input.uri,
    input.mimeType,
    Math.max(0, Math.round(input.durationMs)),
    input.byteSize,
    input.sha256,
  );
  return { ...input, id, status: 'pending' };
}

/** Removes a take that didn't work out (only while the interview is still being recorded). */
export async function deleteRecording(db: SqlDb, id: string): Promise<boolean> {
  const { changes } = await db.runAsync(
    `DELETE FROM recordings WHERE id = ? AND interview_id IN (SELECT id FROM recorded_interviews WHERE status = 'recording')`,
    id,
  );
  return changes > 0;
}

interface RecordingRow {
  id: string;
  entry_key: string;
  uri: string;
  mime_type: string;
  duration_ms: number;
  byte_size: number;
  sha256: string;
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
  status: r.status,
});

export async function listRecordings(db: SqlDb, interviewId: string): Promise<LocalRecording[]> {
  const rows = await db.getAllAsync<RecordingRow>('SELECT * FROM recordings WHERE interview_id = ? ORDER BY rowid', interviewId);
  return rows.map(toRecording);
}

/**
 * Finishes the interview: guide questions with nothing (no notes, no
 * recording, no follow-up) are left out as not asked. Queued for sending.
 * Returns false when there is nothing at all to send.
 */
export async function finishRecordedInterview(db: SqlDb, id: string, now = new Date()): Promise<boolean> {
  const interview = await getRecordedInterview(db, id);
  if (!interview || interview.status !== 'recording') return false;
  const recordings = await listRecordings(db, id);
  const recorded = new Set(recordings.map((r) => r.entryKey));
  const parents = new Set(interview.entries.flatMap((e) => (e.parentKey ? [e.parentKey] : [])));
  const kept = interview.entries.filter(
    (e) => e.parentKey !== null || e.notes.trim() !== '' || recorded.has(e.key) || parents.has(e.key) || e.startMs != null,
  );
  if (kept.length === 0) return false;
  // Never before the start (a phone clock set back would make the server refuse it).
  const endedAt = now.getTime() < Date.parse(interview.startedAt) ? interview.startedAt : now.toISOString();
  await db.runAsync(
    "UPDATE recorded_interviews SET entries = ?, ended_at = ?, status = 'queued' WHERE id = ? AND status = 'recording'",
    JSON.stringify(kept),
    endedAt,
    id,
  );
  return true;
}

/** Discards an interview still being recorded, and its recordings' rows. (The caller deletes the files.) */
export async function discardRecordedInterview(db: SqlDb, id: string): Promise<LocalRecording[]> {
  const recordings = await listRecordings(db, id);
  await db.withTransactionAsync(async () => {
    const { changes } = await db.runAsync("DELETE FROM recorded_interviews WHERE id = ? AND status = 'recording'", id);
    if (changes > 0) await db.runAsync('DELETE FROM recordings WHERE interview_id = ?', id);
  });
  return recordings;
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
      return {
        id: i.id,
        participantId: i.participantId,
        formVersionId: i.formVersionId,
        startedAt: i.startedAt,
        endedAt: i.endedAt ?? i.startedAt,
        entries: i.entries,
        recordings: recordings.map((r) => ({
          id: r.id,
          entryKey: r.entryKey,
          mimeType: r.mimeType as RecordingMeta['mimeType'],
          durationMs: r.durationMs,
          byteSize: r.byteSize,
          sha256: r.sha256,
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
      uris.push(...(await listRecordings(db, id)).map((r) => r.uri));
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
): Promise<{ inProgress: number; waiting: number; audioWaiting: number; rejected: number }> {
  const one = async (sql: string) => (await db.getFirstAsync<{ n: number }>(sql, userId))?.n ?? 0;
  return {
    inProgress: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'recording'"),
    waiting: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'queued'"),
    rejected: await one("SELECT COUNT(*) AS n FROM recorded_interviews WHERE user_id = ? AND status = 'rejected'"),
    audioWaiting: await one(
      "SELECT COUNT(*) AS n FROM recordings r JOIN recorded_interviews i ON i.id = r.interview_id WHERE i.user_id = ? AND r.status = 'pending'",
    ),
  };
}
