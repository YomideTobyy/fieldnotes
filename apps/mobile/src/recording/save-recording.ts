import type { SqlDb } from '../db/sql';
import { addRecording, captureStopped, getRecordedInterview, listPieces, listRecordings, type LocalRecording, type NewRecording, type StoredPiece } from '../participants/recorded-interview-store';
import { scanAdts, type AdtsScan, type ByteSource } from './adts';
import { planFiles } from './join';
import { writeM4a, type ByteSink } from './m4a';

// Turning what was recorded so far into the interview's finished recording.
// The same steps run when Stop is tapped and when a recording that was cut
// off is recovered. The pieces stay on the phone until the interview is
// finished: if anything goes wrong here (no space left, say), nothing is lost
// and it can be tried again.

export interface AudioFiles {
  /** Null: there is no such file. */
  open(uri: string): (ByteSource & { close(): void }) | null;
  create(name: string): { uri: string; sink: ByteSink; close(): void };
  fingerprint(uri: string): Promise<{ byteSize: number; sha256: string }>;
  remove(uri: string): void;
}

/** Files smaller than this without any sound in them are just the beginnings of one. */
const NOTHING_IN_IT = 10_000;

/**
 * Makes the finished recording of everything recorded for this interview.
 * Returns how long the whole recording now is, in milliseconds (0: nothing).
 */
export async function saveRecording(
  db: SqlDb,
  interviewId: string,
  files: AudioFiles,
  newId: () => string,
): Promise<number> {
  const interview = await getRecordedInterview(db, interviewId);
  const firstEntry = interview?.entries[0];
  if (!interview || !firstEntry || interview.status !== 'recording') return 0;
  const before = await listRecordings(db, interviewId);
  const open: { close(): void }[] = [];
  const made: NewRecording[] = [];
  const created: string[] = [];
  const empty: StoredPiece[] = [];
  const pieces = await listPieces(db, interviewId);
  let replaced: LocalRecording[];
  let keptMs: number;
  try {
    const readable: { piece: StoredPiece; source: ByteSource; scan: AdtsScan }[] = [];
    for (const piece of pieces) {
      const source = files.open(piece.uri);
      if (!source) continue;
      open.push(source);
      const scan = await scanAdts(source);
      if (scan) readable.push({ piece, source, scan });
      else if (source.size < NOTHING_IN_IT) empty.push(piece);
    }
    // Normally everything is made anew, as one file, in place of what an
    // earlier Stop made. But if a piece that is in there can't be read any
    // more, the earlier recording is the only one that has its sound: it
    // stays, and what is new comes after it.
    const whole = pieces.every((p) => !p.saved || readable.some((r) => r.piece === p));
    // (Without a start time: finished by an older version of the app. They stay, first.)
    replaced = whole ? before.filter((r) => r.startMs !== null) : [];
    keptMs = before.filter((r) => !replaced.includes(r)).reduce((sum, r) => sum + r.durationMs, 0);
    const used = readable.filter((r) => whole || !r.piece.saved);
    for (const plan of planFiles(used)) {
      const id = newId().toLowerCase();
      const target = files.create(`${id}.m4a`);
      created.push(target.uri);
      try {
        await writeM4a(plan.format, plan.ranges, target.sink);
      } finally {
        target.close();
      }
      made.push({
        id,
        interviewId,
        entryKey: firstEntry.key,
        uri: target.uri,
        mimeType: 'audio/mp4',
        durationMs: plan.durationMs,
        startMs: keptMs + plan.startMs,
        ...(await files.fingerprint(target.uri)),
      });
    }
    await db.withTransactionAsync(async () => {
      for (const r of replaced) await db.runAsync('DELETE FROM recordings WHERE id = ?', r.id);
      for (const r of made) await addRecording(db, r);
      for (const { piece } of used) await db.runAsync('UPDATE recording_pieces SET saved = 1 WHERE interview_id = ? AND number = ?', interviewId, piece.number);
      for (const { number } of empty) await db.runAsync('DELETE FROM recording_pieces WHERE interview_id = ? AND number = ?', interviewId, number);
      await captureStopped(db, interviewId);
    });
  } catch (error) {
    created.forEach((uri) => files.remove(uri));
    throw error;
  } finally {
    open.forEach((file) => file.close());
  }

  replaced.forEach((r) => files.remove(r.uri));
  empty.forEach((piece) => files.remove(piece.uri));
  return keptMs + made.reduce((sum, r) => sum + r.durationMs, 0);
}
