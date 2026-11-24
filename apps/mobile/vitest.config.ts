import { defineConfig } from 'vitest/config';

// Tests of the app's logic (plain TypeScript, no phone needed). Screens are
// tested in a browser with Playwright (e2e/), against the web build.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
