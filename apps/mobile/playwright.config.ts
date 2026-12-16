import { defineConfig } from '@playwright/test';

// Browser tests of the app's web build (the same screens as on a phone),
// run by `pnpm smoke` with the system's Microsoft Edge. E2E_MOBILE_URL is
// where the smoke test serves the build.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_MOBILE_URL,
    channel: process.env.E2E_BROWSER_CHANNEL || 'msedge',
    headless: true,
    // A phone-sized window.
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
    // Recorded interviews: a fake microphone (a test tone), allowed without asking.
    permissions: ['microphone'],
    actionTimeout: 15_000,
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
});
