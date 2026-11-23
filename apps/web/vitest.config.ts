import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Reads REDIS_URL from the repository's .env (CI sets it directly).
    setupFiles: ['./test-setup.ts'],
    testTimeout: 20_000,
  },
});
