// What to warn about before and while recording: storage and battery.

export interface Health {
  /** Free storage in bytes, or null when the phone doesn't say. */
  freeBytes: number | null;
  /** 0 to 1, or null when the phone doesn't say. */
  battery: number | null;
  charging: boolean;
}

export interface Warning {
  what: 'storage' | 'battery';
  /** Critical: the recording should be stopped and saved now (or not be started). */
  critical: boolean;
  /** Storage: about how many minutes still fit. Battery: the percentage left. */
  value: number;
}

const MB = 1_000_000;
/** 64 kbit/s is 8 bytes a millisecond; a little more for safety. */
const BYTES_PER_MS = 9;
/** Kept free for the phone itself, the database and so on. */
const RESERVE = 50 * MB;
const WARN_BELOW_MINUTES = 120;
const CRITICAL_BELOW_MINUTES = 15;

/**
 * Minutes that can still be recorded. Stopping writes the whole recording
 * once more, so every minute (also those already recorded) needs its space twice.
 */
export function minutesLeft(freeBytes: number, recordedMs: number): number {
  return Math.max(0, Math.floor((freeBytes - RESERVE - recordedMs * BYTES_PER_MS) / (2 * BYTES_PER_MS) / 60_000));
}

export function warnings(health: Health, recordedMs: number): Warning[] {
  const found: Warning[] = [];
  if (health.freeBytes !== null) {
    const value = minutesLeft(health.freeBytes, recordedMs);
    if (value < WARN_BELOW_MINUTES) found.push({ what: 'storage', critical: value < CRITICAL_BELOW_MINUTES, value });
  }
  if (health.battery !== null && !health.charging && health.battery <= 0.2) {
    found.push({ what: 'battery', critical: health.battery <= 0.1, value: Math.round(health.battery * 100) });
  }
  return found;
}
