import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import type { TestProject } from 'vitest/node';
import {
  adminQuery,
  COPY_MARKER,
  databaseName,
  dropDatabase,
  isCopyName,
  testDatabaseUrl,
} from './test-database.js';

const apiDir = resolve(import.meta.dirname, '..');
config({ path: resolve(apiDir, '../../.env'), quiet: true });

declare module 'vitest' {
  export interface ProvidedContext {
    /** The migrated template database each test file copies. */
    testDatabaseUrl: string;
  }
}

/**
 * Drops per-file copies left behind by an aborted run. Only databases that have
 * both a copy name for this template and our marker comment are dropped.
 * (Running two test runs at the same time against one template is not supported.)
 */
async function dropLeftoverCopies(template: URL) {
  const rows = await adminQuery<{ datname: string }>(
    template,
    `SELECT datname FROM pg_database
     WHERE shobj_description(oid, 'pg_database') = '${COPY_MARKER}'`,
  );
  for (const { datname } of rows) {
    if (isCopyName(template, datname)) {
      await dropDatabase(template, datname);
    }
  }
}

/** Recreates the template database and applies all migrations to it. */
async function resetTemplate(template: URL) {
  const name = databaseName(template);
  await dropLeftoverCopies(template);
  await dropDatabase(template, name);
  await adminQuery(template, `CREATE DATABASE "${name}"`);

  const migrate = spawnSync('pnpm exec prisma migrate deploy', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: template.href },
    shell: true,
    encoding: 'utf8',
  });
  if (migrate.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${migrate.stdout}\n${migrate.stderr}`);
  }
}

export default async function setup(project: TestProject) {
  const template = testDatabaseUrl(process.env);
  await resetTemplate(template);
  project.provide('testDatabaseUrl', template.href);

  // Watch mode runs this setup once; pick up new migrations on every re-run too.
  project.onTestsRerun(() => resetTemplate(template));

  return async () => {
    await dropLeftoverCopies(template);
    await dropDatabase(template, databaseName(template));
  };
}
