import { MAX_SYNC_INTERVIEWS, MAX_SYNC_PARTICIPANTS, type SyncSubmissionsResponseParsed } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import { markParticipant, queuedParticipants } from './participant-store';
import { dropRecorded, isErased } from './removed';
import { markRecordedInterview, markRecording, pendingRecordings, queuedRecordedInterviews, type LocalRecording } from './recorded-interview-store';

// Sending participants, recorded interviews and their audio (Phase 6).
//
// The order matters: participants first (a survey or interview names one),
// then the interviews' details, then each audio file (the server only takes
// a file for an interview it has). Every step is safe to repeat: everything
// has an id made on the phone, and the server answers "duplicate" for what it
// already has. A connection lost mid-way just leaves the rest for next time.

type Send = (items: unknown[]) => Promise<SyncSubmissionsResponseParsed | null>;

export interface FieldworkResult {
  sent: number;
  rejected: number;
  sessionEnded: boolean;
  /** Phase 11b: audio files of interviews erased on the server, to delete from the phone. */
  dropFiles?: string[];
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function applyResults(
  response: SyncSubmissionsResponseParsed,
  ids: string[],
  mark: (id: string, result: { status: 'sent' } | { status: 'rejected'; problems: { code: string; message: string }[] }) => Promise<void>,
  count: FieldworkResult,
) {
  for (const result of response.results) {
    const id = ids[result.index];
    if (!id) continue;
    if (result.status === 'rejected') {
      await mark(id, { status: 'rejected', problems: result.errors.map((e) => ({ code: e.code, message: e.message })) });
      count.rejected += 1;
    } else {
      await mark(id, { status: 'sent' });
      count.sent += 1;
    }
  }
}

/** Participants added on this phone. Throws OfflineError when the server can't be reached. */
export async function uploadParticipants(db: SqlDb, userId: string, send: Send): Promise<FieldworkResult> {
  const count: FieldworkResult = { sent: 0, rejected: 0, sessionEnded: false };
  const queued = await queuedParticipants(db, userId);
  for (const batch of chunks(queued, MAX_SYNC_PARTICIPANTS)) {
    const response = await send(
      batch.map((p) => ({
        id: p.id,
        projectId: p.projectId,
        code: p.code,
        consentDate: p.consentDate,
        recordingConsent: p.recordingConsent,
        consentNote: p.consentNote,
        createdAt: p.createdAt,
      })),
    );
    if (!response) return { ...count, sessionEnded: true };
    await applyResults(response, batch.map((p) => p.id), (id, r) => markParticipant(db, id, r), count);
  }
  return count;
}

/**
 * Finished recorded interviews (their details; the audio follows). One a
 * research lead erased on the server is removed from the phone (Phase 11b).
 */
export async function uploadRecordedInterviews(db: SqlDb, userId: string, send: Send): Promise<FieldworkResult> {
  const count: FieldworkResult = { sent: 0, rejected: 0, sessionEnded: false };
  const queued = await queuedRecordedInterviews(db, userId);
  // A few at a time: each can hold many notes, and the request must stay small.
  for (const batch of chunks(queued, Math.min(5, MAX_SYNC_INTERVIEWS))) {
    const response = await send(batch);
    if (!response) return { ...count, sessionEnded: true };
    await applyResults(
      response,
      batch.map((i) => i.id),
      async (id, r) => {
        if (r.status === 'rejected' && isErased(r.problems)) count.dropFiles = [...(count.dropFiles ?? []), ...(await dropRecorded(db, id))];
        else await markRecordedInterview(db, id, r);
      },
      count,
    );
  }
  return count;
}

/** What became of one audio file: 'gone' = no longer on this phone; null = the session ended. */
export type FileOutcome = 'uploaded' | 'rejected' | 'gone' | null;

/**
 * The audio files of interviews the server has, one at a time (they can be
 * large). `late`: ids of files that did not get through before. They go last,
 * so one that never gets through does not hold up the others.
 */
export async function uploadRecordingFiles(
  db: SqlDb,
  userId: string,
  send: (recording: LocalRecording) => Promise<FileOutcome>,
  late: Set<string> = new Set(),
): Promise<FieldworkResult> {
  const count: FieldworkResult = { sent: 0, rejected: 0, sessionEnded: false };
  const pending = await pendingRecordings(db, userId);
  for (const recording of [...pending.filter((r) => !late.has(r.id)), ...pending.filter((r) => late.has(r.id))]) {
    let result: FileOutcome;
    try {
      result = await send(recording);
    } catch (error) {
      late.add(recording.id);
      throw error;
    }
    late.delete(recording.id);
    if (result === null) return { ...count, sessionEnded: true };
    await markRecording(db, recording.id, result === 'uploaded' ? 'uploaded' : 'failed');
    if (result === 'uploaded') count.sent += 1;
    else count.rejected += 1;
  }
  return count;
}
