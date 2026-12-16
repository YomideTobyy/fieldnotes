import type { Health } from './warnings';

// The same in a browser (the web build, for testing). Tests pretend a low
// battery or full storage through these two browser functions.

interface BrowserBattery {
  level: number;
  charging: boolean;
}

export async function readHealth(): Promise<Health> {
  const browser = navigator as Navigator & { getBattery?: () => Promise<BrowserBattery> };
  const battery = await browser.getBattery?.().catch(() => null);
  const storage = await browser.storage?.estimate?.().catch(() => null);
  return {
    freeBytes: storage?.quota === undefined ? null : storage.quota - (storage.usage ?? 0),
    battery: battery?.level ?? null,
    charging: battery?.charging ?? true,
  };
}
