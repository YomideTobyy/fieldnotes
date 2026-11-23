import { afterAll, inject } from 'vitest';
import {
  adminQuery,
  COPY_MARKER,
  databaseName,
  dropDatabase,
  isCopyName,
  newCopyName,
  withDatabase,
} from '@fieldnotes/db/testing';

// Runs before each test file. Gives the file its own fresh database, copied from
// the migrated template that global-setup.ts prepared. Copying is fast, and it
// means no test file depends on what another file left behind.
const template = new URL(inject('testDatabaseUrl'));
const copyName = newCopyName(template);
if (!isCopyName(template, copyName)) {
  throw new Error(`Unexpected test database name "${copyName}"`);
}

await adminQuery(template, `CREATE DATABASE "${copyName}" TEMPLATE "${databaseName(template)}"`);
await adminQuery(template, `COMMENT ON DATABASE "${copyName}" IS '${COPY_MARKER}'`);

// Environment variables win over the root .env file (for ConfigModule too),
// so the app under test connects to this file's database.
process.env.DATABASE_URL = withDatabase(template, copyName).href;

// Lets the tests run where no .env exists (e.g. CI). A real .env value wins.
process.env.JWT_SECRET ??= 'test-only-secret-that-is-at-least-32-characters-long';

// One browser origin allowed, so the CORS tests have something to check.
process.env.CORS_ORIGINS = 'http://localhost:5173';

// Registered first, so it runs after the test file's own afterAll (which closes the app).
afterAll(async () => {
  await dropDatabase(template, copyName);
});
