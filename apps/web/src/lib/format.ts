// Small display helpers shared by the dashboard pages.

/** 1536 -> "1.5 KB". */
export function bytes(size: number | null | undefined): string {
  if (size === null || size === undefined) return '-';
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

export type Status = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED';

export const inProgress = (status: Status) => status === 'QUEUED' || status === 'RUNNING';
