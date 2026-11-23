// Small display helpers shared by the dashboard pages.

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

/** "23 Nov 2026, 10:32" (UTC), or "-" for nothing. */
export function when(iso: string | null | undefined): string {
  return iso ? dateTime.format(new Date(iso)) : '-';
}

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

export const STATUS_LABELS: Record<Status, string> = {
  QUEUED: 'Waiting',
  RUNNING: 'Working',
  SUCCEEDED: 'Ready',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
};

export const inProgress = (status: Status) => status === 'QUEUED' || status === 'RUNNING';
