// Times on the one timeline of an interview's recording (the app and the dashboard).

/** 75000 -> "1:15"; 3675000 -> "1:01:15" */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}:${two(seconds % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

/** Where each part begins. */
export function partStarts(durations: number[]): number[] {
  let at = 0;
  return durations.map((duration) => (at += duration) - duration);
}

/** The part that plays at `ms`, and how far into it. Null: there are no parts. */
export function partAt(durations: number[], ms: number): { part: number; ms: number } | null {
  if (durations.length === 0) return null;
  const starts = partStarts(durations);
  const at = Math.max(0, ms);
  const part = Math.max(0, starts.findLastIndex((start) => start <= at));
  return { part, ms: Math.min(durations[part]!, at - starts[part]!) };
}
