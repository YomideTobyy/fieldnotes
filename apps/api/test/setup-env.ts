import { inject } from 'vitest';
import { testDatabaseUrl } from './test-database.js';

// Environment variables win over the root .env file (for ConfigModule too),
// so the app under test connects to the throwaway database.
process.env.DATABASE_URL = inject('testDatabaseUrl');

// Belt and braces: re-run the safety check on what the app will actually use.
testDatabaseUrl({ TEST_DATABASE_URL: process.env.DATABASE_URL });

// Lets the tests run where no .env exists (e.g. CI). A real .env value wins.
process.env.JWT_SECRET ??= 'test-only-secret-that-is-at-least-32-characters-long';
