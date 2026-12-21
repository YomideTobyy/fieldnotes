import type { RemovedItems } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import { listPieces, listRecordings } from './recorded-interview-store';

// Phase 11b: surveys and interviews a research lead voided or erased on the
// server. The phone forgets its copies of them, but only of work it has sent:
// anything not sent yet is never touched by what the server says.
//
// - An erased one that is sent again is answered "erased": the copy goes
//   (dropRecorded, and the survey upload deletes its own row).
// - After each send, the phone asks which of its sent work was voided or
//   erased (GET /sync/removed) and forgets it (forgetRemoved). A voided
//   interview whose audio has not all arrived yet is kept until it has: the
//   server keeps a voided interview's audio, in case it is restored.

/** Whether the server answered "a research lead erased this". */
export const isErased = (problems: { code: string }[]): boolean => problems.some((p) => p.code === 'erased');

/** Deletes a recorded interview with its recordings and pieces. Returns the files to delete. */
export async function dropRecorded(db: SqlDb, id: string): Promise<string[]> {
  const uris = [...(await listRecordings(db, id)).map((r) => r.uri), ...(await listPieces(db, id)).map((p) => p.uri)];
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM recording_pieces WHERE interview_id = ?', id);
    await db.runAsync('DELETE FROM recordings WHERE interview_id = ?', id);
    await db.runAsync('DELETE FROM recorded_interviews WHERE id = ?', id);
  });
  return uris;
}

/**
 * Forgets this account's sent surveys and interviews that were voided or
 * erased on the server. Returns how many went, and the audio files to delete.
 */
export async function forgetRemoved(db: SqlDb, userId: string, removed: RemovedItems): Promise<{ forgotten: number; uris: string[] }> {
  const erased = new Set(removed.erased);
  let forgotten = 0;
  const uris: string[] = [];
  for (const id of new Set([...removed.voided, ...removed.erased])) {
    // A survey (the "interviews" table holds filled-in surveys).
    const { changes } = await db.runAsync("DELETE FROM interviews WHERE id = ? AND user_id = ? AND status = 'sent'", id, userId);
    forgotten += changes;
    // A recorded interview.
    const recorded = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM recorded_interviews WHERE id = ? AND user_id = ? AND status = 'sent'",
      id,
      userId,
    );
    if (!recorded) continue;
    if (!erased.has(id)) {
      const waiting = await db.getFirstAsync<{ n: number }>(
        "SELECT COUNT(*) AS n FROM recordings WHERE interview_id = ? AND status <> 'uploaded'",
        id,
      );
      if ((waiting?.n ?? 0) > 0) continue; // voided: its audio still goes to the server first
    }
    uris.push(...(await dropRecorded(db, id)));
    forgotten += 1;
  }
  return { forgotten, uris };
}
