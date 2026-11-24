import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';

// Helpers for test suites that need a real database (used by the API's and
// the worker's tests; not part of the apps themselves).
//
// The API tests use two kinds of database, both on the dev Postgres server:
//
// - a template, "<devdb>_test" (e.g. fieldnotes_test), migrated once per run;
// - one copy of the template per test file, "<template>_<8 random characters>",
//   marked with COPY_MARKER, so files never see each other's data.
//
// The worker tests use their own "<devdb>_worker_test", so both suites can run
// at the same time.
//
// Every database the tests create or drop is checked by the functions below,
// so the dev database (or anything else on the server) is never touched.

/** Stored as a comment on each per-file copy, so cleanup only drops our own copies. */
export const COPY_MARKER = 'fieldnotes-e2e-copy';

export interface TestDatabaseOptions {
  /** Appended to the dev database's name. Must end in "_test". Default "_test". */
  suffix?: string;
  /** Environment variable that may name the test database explicitly. Default TEST_DATABASE_URL. */
  explicitVariable?: string;
}

export function testDatabaseUrl(env: NodeJS.ProcessEnv, options: TestDatabaseOptions = {}): URL {
  const { suffix = '_test', explicitVariable = 'TEST_DATABASE_URL' } = options;
  const explicit = env[explicitVariable];
  const base = explicit ?? env.DATABASE_URL;
  if (!base) {
    throw new Error(`Set DATABASE_URL (in the root .env) or ${explicitVariable}.`);
  }

  const url = new URL(base);
  if (!explicit) {
    // fieldnotes -> fieldnotes_test, on the same Postgres server.
    url.pathname = `${url.pathname}${suffix}`;
  }

  const name = databaseName(url);
  if (!/^[a-z0-9_]+_test$/.test(name) || name === devDatabaseName(env)) {
    throw new Error(
      `Refusing to use "${name}" as the test database: its name must end in "_test" ` +
        '(lower-case letters, digits and "_") and differ from the dev database. ' +
        'The tests drop and recreate it.',
    );
  }
  return url;
}

/** A fresh name for a per-file copy of `template`. */
export function newCopyName(template: URL): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const suffix = Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * 36)]);
  return `${databaseName(template)}_${suffix.join('')}`;
}

/** True only for names newCopyName() can produce for this template. */
export function isCopyName(template: URL, name: string): boolean {
  return new RegExp(`^${databaseName(template)}_[a-z0-9]{8}$`).test(name);
}

export function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.slice(1));
}

function devDatabaseName(env: NodeJS.ProcessEnv): string {
  return env.DATABASE_URL ? databaseName(new URL(env.DATABASE_URL)) : '';
}

/** A copy of `url` pointing at another database on the same server. */
export function withDatabase(url: URL, name: string): URL {
  const copy = new URL(url);
  copy.pathname = `/${name}`;
  return copy;
}

/** Runs SQL against the server's built-in "postgres" database. */
export async function adminQuery<Row extends object = object>(
  url: URL,
  sql: string,
): Promise<Row[]> {
  const client = new pg.Client({ connectionString: withDatabase(url, 'postgres').href });
  try {
    await client.connect();
  } catch (error) {
    const code = (error as { code?: string }).code;
    throw new Error(
      code === '28P01'
        ? `Postgres at ${url.host} refused the user name or password in DATABASE_URL. ` +
            'If another project\'s database is using that port, stop it or change POSTGRES_PORT.'
        : `Cannot reach Postgres at ${url.host}. Is it running? Try: pnpm infra:up`,
      { cause: error },
    );
  }
  try {
    return (await client.query<Row>(sql)).rows;
  } finally {
    await client.end();
  }
}

export async function dropDatabase(url: URL, name: string) {
  await adminQuery(url, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}

/** Drops and recreates the database `url` names (after the safety checks above). */
export async function recreateDatabase(url: URL) {
  const name = databaseName(url);
  if (!/^[a-z0-9_]+_test$/.test(name)) {
    throw new Error(`Refusing to recreate "${name}": only databases ending in "_test".`);
  }
  await dropDatabase(url, name);
  await adminQuery(url, `CREATE DATABASE "${name}"`);
}

/** This package's folder (holds prisma/ and prisma7.config.ts). */
const packageDir = resolve(import.meta.dirname, '..');

/** Applies every migration to the database at `url` (prisma migrate deploy). */
export function migrate(url: URL): void {
  const result = spawnSync('pnpm exec prisma migrate deploy', {
    cwd: packageDir,
    env: { ...process.env, DATABASE_URL: url.href },
    shell: true,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${result.stdout}\n${result.stderr}`);
  }
}

/** Runs SQL (several statements allowed, no parameters) in the database `url` names. */
export async function runSql<Row extends object = object>(url: URL, sql: string): Promise<Row[]> {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    const result = (await client.query(sql)) as unknown as pg.QueryResult<Row> | pg.QueryResult<Row>[];
    // Several statements give several results: the rows of the last one are returned.
    return (Array.isArray(result) ? result.at(-1)! : result).rows;
  } finally {
    await client.end();
  }
}

/** The migrations folder (one subfolder per migration, applied in name order). */
export const migrationsDir = resolve(packageDir, 'prisma', 'migrations');

/**
 * The difference between the database at `url` and schema.prisma, as SQL;
 * '' when they match exactly (no "drift").
 */
export function schemaDrift(url: URL): string {
  const result = spawnSync(
    'pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script',
    { cwd: packageDir, env: { ...process.env, DATABASE_URL: url.href }, shell: true, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`prisma migrate diff failed:\n${result.stdout}\n${result.stderr}`);
  }
  // An empty difference prints only comments.
  return result.stdout
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('--') && !line.startsWith('Loaded Prisma config'))
    .join('\n');
}
