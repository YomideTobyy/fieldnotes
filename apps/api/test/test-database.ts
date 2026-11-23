import pg from 'pg';

/**
 * The tests use two kinds of database, both on the dev Postgres server:
 *
 * - a template, "<devdb>_test" (e.g. fieldnotes_test), migrated once per run
 *   by global-setup.ts;
 * - one copy of the template per test file, "<template>_<8 random characters>",
 *   made by setup-env.ts and marked with COPY_MARKER, so files never see each
 *   other's data.
 *
 * Every database the tests create or drop is checked by the functions below,
 * so the dev database (or anything else on the server) is never touched.
 */

/** Stored as a comment on each per-file copy, so cleanup only drops our own copies. */
export const COPY_MARKER = 'fieldnotes-e2e-copy';

export function testDatabaseUrl(env: NodeJS.ProcessEnv): URL {
  const explicit = env.TEST_DATABASE_URL;
  const base = explicit ?? env.DATABASE_URL;
  if (!base) {
    throw new Error('Set DATABASE_URL (in the root .env) or TEST_DATABASE_URL.');
  }

  const url = new URL(base);
  if (!explicit) {
    // fieldnotes -> fieldnotes_test, on the same Postgres server.
    url.pathname = `${url.pathname}_test`;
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
