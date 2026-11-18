import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { databaseName, testDatabaseUrl } from './test-database.js';

const apiDir = resolve(import.meta.dirname, '..');
config({ path: resolve(apiDir, '../../.env'), quiet: true });

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

/** Runs SQL against the server's built-in "postgres" database. */
async function admin(url: URL, sql: string) {
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const client = new pg.Client({ connectionString: adminUrl.href });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `Cannot reach Postgres at ${url.host}. Is it running? Try: pnpm infra:up`,
      { cause: error },
    );
  }
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/** Drops and recreates the test database, then applies all migrations. */
async function resetDatabase(url: URL) {
  const name = databaseName(url);
  // WITH (FORCE) closes connections left behind by an earlier, aborted run.
  await admin(url, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin(url, `CREATE DATABASE "${name}"`);

  const migrate = spawnSync('pnpm exec prisma migrate deploy', {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: url.href },
    shell: true,
    encoding: 'utf8',
  });
  if (migrate.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${migrate.stdout}\n${migrate.stderr}`);
  }
}

export default async function setup(project: TestProject) {
  const url = testDatabaseUrl(process.env);
  await resetDatabase(url);
  project.provide('testDatabaseUrl', url.href);

  // In watch mode this setup runs once, but the tests re-run on every save:
  // start each re-run from an empty database too.
  project.onTestsRerun(() => resetDatabase(url));

  return async () => {
    await admin(url, `DROP DATABASE IF EXISTS "${databaseName(url)}" WITH (FORCE)`);
  };
}
