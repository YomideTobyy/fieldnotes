import { framesToMs, sameFormat, SAMPLES_PER_FRAME, sampleRateOf, type AacFormat, type AdtsScan, type ByteSource } from './adts';
import type { FrameRange } from './m4a';

// Deciding which .m4a file(s) an interview's recorded pieces become. A piece
// is what was recorded between a start and a stop (or a crash). Normally they
// all go into ONE file. Only a very long interview gets more: a file is read
// into the phone's memory to work out its fingerprint, and has to be sent
// again from the beginning if the connection drops, so none may grow forever.

/** The longest a single file gets: 90 minutes, about 43 MB. */
export const MAX_FILE_MS = 90 * 60_000;

export interface PlannedFile {
  format: AacFormat;
  ranges: FrameRange[];
  /** Where it begins, counted from the start of the interview's recording. */
  startMs: number;
  durationMs: number;
}

export function planFiles(pieces: { source: ByteSource; scan: AdtsScan }[], maxFileMs = MAX_FILE_MS): PlannedFile[] {
  const files: PlannedFile[] = [];
  let open: { file: PlannedFile; frames: number } | null = null;
  let startMs = 0;
  const close = () => {
    if (!open) return;
    open.file.durationMs = framesToMs(open.frames, open.file.format);
    startMs += open.file.durationMs;
    files.push(open.file);
    open = null;
  };
  for (const { source, scan } of pieces) {
    const limit = Math.max(1, Math.floor((maxFileMs * sampleRateOf(scan.format)) / 1000 / SAMPLES_PER_FRAME));
    let from = 0;
    while (from < scan.lengths.length) {
      if (open && (!sameFormat(open.file.format, scan.format) || open.frames >= limit)) close();
      open ??= { file: { format: scan.format, ranges: [], startMs, durationMs: 0 }, frames: 0 };
      const to = Math.min(scan.lengths.length, from + limit - open.frames);
      open.file.ranges.push({ source, scan, from, to });
      open.frames += to - from;
      from = to;
    }
  }
  close();
  return files;
}
