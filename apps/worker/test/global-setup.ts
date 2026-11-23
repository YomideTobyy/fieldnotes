import {
  databaseName,
  dropDatabase,
  migrate,
  recreateDatabase,
  testDatabaseUrl,
} from '@fieldnotes/db/testing';
import type { TestProject } from 'vitest/node';
import { loadDotEnv } from '../src/env.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /** This run's database: "<dev database>_worker_test", fresh and migrated. */
    workerDatabaseUrl: string;
  }
}

// Runs once per test run. The worker's tests get their own database (separate
// from the API tests' "_test" databases, so both suites can run at once), and
// it is dropped at the end. The dev database is never touched.
export default async function setup(project: TestProject) {
  loadDotEnv();
  const url = testDatabaseUrl(process.env, {
    suffix: '_worker_test',
    explicitVariable: 'WORKER_TEST_DATABASE_URL',
  });
  await recreateDatabase(url);
  migrate(url);
  project.provide('workerDatabaseUrl', url.href);

  return async () => {
    await dropDatabase(url, databaseName(url));
  };
}
