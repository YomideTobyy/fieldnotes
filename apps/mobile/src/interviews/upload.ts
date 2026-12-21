import { MAX_SYNC_BATCH, MAX_SYNC_REQUEST_BYTES, type SyncSubmissionsResponseParsed } from '@fieldnotes/shared';
import { ServerError } from '../api/client';
import type { SqlDb } from '../db/sql';
import { isErased } from '../participants/removed';

// Sending finished interviews to the server (POST /sync/submissions).
//
// The queue is simply the interviews with status 'queued', oldest first. Each
// batch is sent, then every interview is marked by the server's answer for it:
//   created / duplicate -> sent (duplicate: the server already had it, e.g.
//                          the phone never heard the answer last time)
//   rejected            -> rejected, with the server's reasons
// If the connection fails mid-way, the rest simply stays queued: sending again
// later is always safe, because each interview keeps its id.

export interface UploadItem {
  id: string;
  formVersionId: string;
  /** The participant the survey is about (Phase 6); left out when none. */
  participantId?: string;
  answers: unknown;
  collectedAt: string;
}

/** Sends one batch. null: the session has ended. Throws when offline. */
export type SendBatch = (items: UploadItem[]) => Promise<SyncSubmissionsResponseParsed | null>;

export interface UploadResult {
  sent: number;
  rejected: number;
  /** Erased on the server by a research lead (Phase 11b): removed from this phone. */
  dropped?: number;
  /** Still waiting (e.g. the session ended mid-way). */
  remaining: number;
  sessionEnded: boolean;
}

/** Leaves room for the request's own wrapping ({"submissions":[...]}) below the server's limit. */
const BATCH_BYTES = MAX_SYNC_REQUEST_BYTES - 10_000;

/** Bytes this text takes as UTF-8 (what is actually sent). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdfff) bytes += 2; // half of a 4-byte character
    else bytes += 3;
  }
  return bytes;
}

/**
 * Groups items so each request stays under the server's limits: at most
 * MAX_SYNC_BATCH items and BATCH_BYTES of JSON. An item too big on its own
 * still goes alone (the server will say why it can't take it).
 */
export function batches(items: UploadItem[], maxBytes = BATCH_BYTES, maxItems = MAX_SYNC_BATCH): UploadItem[][] {
  const result: UploadItem[][] = [];
  let current: UploadItem[] = [];
  let size = 0;
  for (const item of items) {
    const itemSize = utf8Length(JSON.stringify(item)) + 1; // + the comma between items
    if (current.length > 0 && (current.length >= maxItems || size + itemSize > maxBytes)) {
      result.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += itemSize;
  }
  if (current.length > 0) result.push(current);
  return result;
}

interface QueuedRow {
  id: string;
  form_version_id: string;
  answers: string;
  finished_at: string;
  participant_id: string | null;
}

async function queued(db: SqlDb, userId: string): Promise<UploadItem[]> {
  const rows = await db.getAllAsync<QueuedRow>(
    `SELECT id, form_version_id, answers, finished_at, participant_id FROM interviews
     WHERE user_id = ? AND status = 'queued' ORDER BY finished_at, id`,
    userId,
  );
  return rows.map((row) => ({
    id: row.id,
    formVersionId: row.form_version_id,
    ...(row.participant_id ? { participantId: row.participant_id } : {}),
    answers: JSON.parse(row.answers) as unknown,
    collectedAt: row.finished_at,
  }));
}

/**
 * Sends every finished interview of `userId`. Throws OfflineError (from
 * `send`) when the server can't be reached; what was sent before that stays
 * marked as sent.
 */
export async function uploadQueued(db: SqlDb, userId: string, send: SendBatch, now = () => new Date()): Promise<UploadResult> {
  const items = await queued(db, userId);
  let sent = 0;
  let rejected = 0;
  let dropped = 0;
  let done = 0;
  // Batches still to send, next first.
  const pending = batches(items);
  while (pending.length > 0) {
    const batch = pending.shift()!;
    let response: SyncSubmissionsResponseParsed | null;
    try {
      response = await send(batch);
    } catch (error) {
      if (error instanceof ServerError && error.status === 413) {
        if (batch.length > 1) {
          // Too big for this server after all (its limit may differ): halves.
          const half = Math.ceil(batch.length / 2);
          pending.unshift(batch.slice(0, half), batch.slice(half));
          continue;
        }
        // One interview too big on its own: mark it, so it doesn't block the
        // ones behind it.
        await db.runAsync(
          "UPDATE interviews SET status = 'rejected', problems = ? WHERE id = ? AND status = 'queued'",
          JSON.stringify([{ questionId: null, code: 'too_large', message: 'This interview is too large to send. Shorten the longest answers.' }]),
          batch[0]!.id,
        );
        rejected += 1;
        done += 1;
        continue;
      }
      throw error;
    }
    if (!response) {
      return { sent, rejected, ...(dropped ? { dropped } : {}), remaining: items.length - done, sessionEnded: true };
    }
    await db.withTransactionAsync(async () => {
      for (const result of response.results) {
        const item = batch[result.index];
        if (!item) continue;
        if (result.status === 'created' || result.status === 'duplicate') {
          await db.runAsync(
            "UPDATE interviews SET status = 'sent', sent_at = ?, problems = NULL WHERE id = ? AND status = 'queued'",
            now().toISOString(),
            item.id,
          );
          sent += 1;
        } else if (isErased(result.errors)) {
          // A research lead erased it for good: the phone's copy goes too.
          await db.runAsync("DELETE FROM interviews WHERE id = ? AND status = 'queued'", item.id);
          dropped += 1;
        } else {
          await db.runAsync(
            "UPDATE interviews SET status = 'rejected', problems = ? WHERE id = ? AND status = 'queued'",
            JSON.stringify(result.errors),
            item.id,
          );
          rejected += 1;
        }
      }
    });
    done += batch.length;
  }
  return { sent, rejected, ...(dropped ? { dropped } : {}), remaining: items.length - sent - rejected - dropped, sessionEnded: false };
}
