import { defineConfig } from '@playwright/test';

// Browser tests of the dashboard, run by `pnpm smoke` against its own
// throwaway servers (E2E_BASE_URL). They drive a browser already installed on
// the machine (Microsoft Edge on Windows by default; E2E_BROWSER_CHANNEL to
// change), so no browser has to be downloaded.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL,
    channel: process.env.E2E_BROWSER_CHANNEL || 'msedge',
    headless: true,
    trace: 'retain-on-failure',
  },
});
