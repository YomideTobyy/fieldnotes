import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Creates a fresh, migrated "<dev database>_worker_test" and drops it after the run.
    globalSetup: ['./test/global-setup.ts'],
    // Reads REDIS_URL from the repository's .env and points DATABASE_URL at the test database.
    setupFiles: ['./test/setup-env.ts'],
    // The files share that database, so run them one at a time.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
