import * as Battery from 'expo-battery';
import { Paths } from 'expo-file-system';
import type { Health } from './warnings';

/** How much storage and battery the phone has left. Never fails: what it can't tell is null. */
export async function readHealth(): Promise<Health> {
  const [level, state] = await Promise.all([
    Battery.getBatteryLevelAsync().catch(() => -1),
    Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN),
  ]);
  let freeBytes: number | null = null;
  try {
    freeBytes = Paths.availableDiskSpace;
  } catch {
    // The phone won't say.
  }
  return {
    freeBytes,
    battery: level >= 0 ? level : null,
    charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL,
  };
}
