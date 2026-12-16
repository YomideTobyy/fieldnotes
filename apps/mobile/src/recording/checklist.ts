import type { RecordedEntry } from '../participants/recorded-interview-store';

// The questions of an interview as a checklist, and when each began in the
// recording. One question at a time is being asked (the "current" one):
// choosing a question, or ticking the one before it, makes it current, and
// its time is noted if the recording runs. A time noted once stays, except
// when the checklist had moved on by itself to a question that was then left
// alone (see AUTO_SECONDS).

/** A question moved to automatically and left within this time was not asked. */
const AUTO_SECONDS = 10;

export interface Checklist {
  entries: RecordedEntry[];
  current: string | null;
}

/** `position`: where the recording is, in milliseconds, or null when none is running. */
type Position = number | null;

const change = (entries: RecordedEntry[], key: string, with_: Partial<RecordedEntry>) =>
  entries.map((e) => (e.key === key ? { ...e, ...with_ } : e));

/** The question to show as current when an interview is opened: the first one not done. */
export function firstOpen(entries: RecordedEntry[]): string | null {
  return entries.find((e) => !e.done)?.key ?? null;
}

function makeCurrent({ entries, current }: Checklist, key: string, position: Position, auto: boolean): Checklist {
  if (key === current) return recordingAt({ entries, current }, position);
  let next = entries;
  const left = entries.find((e) => e.key === current);
  const untouched = left?.auto && !left.done && left.notes.trim() === '' && !entries.some((e) => e.parentKey === left.key);
  if (untouched && position !== null && left.startMs != null && position - left.startMs < AUTO_SECONDS * 1000) {
    next = change(next, left.key, { startMs: null, auto: undefined });
  }
  const chosen = next.find((e) => e.key === key);
  if (!chosen) return { entries: next, current };
  if (position !== null && chosen.startMs == null) next = change(next, key, { startMs: position, ...(auto ? { auto: true } : {}) });
  return { entries: next, current: key };
}

/** The question now being asked. */
export const choose = (list: Checklist, key: string, position: Position): Checklist => makeCurrent(list, key, position, false);

/** The recording started or went on: the current question begins now, unless it already had. */
export function recordingAt({ entries, current }: Checklist, position: Position): Checklist {
  const asked = entries.find((e) => e.key === current);
  if (position === null || !asked || asked.startMs != null) return { entries, current };
  return { entries: change(entries, asked.key, { startMs: position, auto: true }), current };
}

/**
 * Ticks a question as done, or takes the tick away. A question ticked before
 * it had a time gets this one. After the current question, the next one not
 * done becomes current.
 */
export function tick(list: Checklist, key: string, position: Position): Checklist {
  const entry = list.entries.find((e) => e.key === key);
  if (!entry) return list;
  if (entry.done) return { ...list, entries: change(list.entries, key, { done: false }) };
  const entries = change(list.entries, key, { done: true, ...(entry.startMs == null && position !== null ? { startMs: position } : {}) });
  if (key !== list.current) return { ...list, entries };
  const next = entries.slice(entries.findIndex((e) => e.key === key) + 1).find((e) => !e.done);
  return next ? makeCurrent({ entries, current: key }, next.key, position, true) : { entries, current: key };
}
