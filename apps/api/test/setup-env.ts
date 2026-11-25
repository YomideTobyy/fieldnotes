import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QUEUES } from '@fieldnotes/shared';
import { Queue } from 'bullmq';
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

// The job queue: the dev Redis (or CI's), but under a key prefix of this
// file's own, so no real job is ever seen or touched; deleted at the end.
process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
// Kept now: a test file may point REDIS_URL elsewhere (see queue-down.e2e.test.ts).
const redisUrl = process.env.REDIS_URL;
const queuePrefix = `fieldnotes-test-${copyName.slice(-8)}`;
process.env.QUEUE_PREFIX = queuePrefix;

// Export files go to a throwaway folder.
const exportsDir = await mkdtemp(join(tmpdir(), 'fieldnotes-api-exports-'));
process.env.EXPORTS_DIR = exportsDir;
// Recordings too (never the real storage folder).
const recordingsDir = await mkdtemp(join(tmpdir(), 'fieldnotes-api-recordings-'));
process.env.RECORDINGS_DIR = recordingsDir;

// Registered first, so it runs after the test file's own afterAll (which closes the app).
afterAll(async () => {
  await dropDatabase(template, copyName);
  await rm(exportsDir, { recursive: true, force: true });
  await rm(recordingsDir, { recursive: true, force: true });
  const queue = new Queue(QUEUES.exports, {
    connection: { url: redisUrl, enableOfflineQueue: false },
    prefix: queuePrefix,
  });
  queue.on('error', () => undefined); // reported by the tests themselves, if at all
  try {
    await queue.waitUntilReady();
    await queue.obliterate({ force: true });
  } finally {
    await queue.close();
  }
});
