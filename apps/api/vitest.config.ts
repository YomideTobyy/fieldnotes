import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.e2e.test.ts'],
    // Creates a throwaway database, migrates it, and drops it after the run.
    globalSetup: ['./test/global-setup.ts'],
    // Points DATABASE_URL at that database before any app code is imported.
    setupFiles: ['./test/setup-env.ts'],
    // All e2e files share the one test database, so run them one at a time.
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
