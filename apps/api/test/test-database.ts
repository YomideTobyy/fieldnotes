/**
 * Works out which database the tests may use, and refuses anything that could be
 * the dev database. Used by global-setup.ts and setup-env.ts.
 */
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
  const devName = env.DATABASE_URL ? databaseName(new URL(env.DATABASE_URL)) : '';
  if (!/^[a-z0-9_]+_test$/.test(name) || name === devName) {
    throw new Error(
      `Refusing to run tests against database "${name}": its name must end in ` +
        '"_test" and differ from the dev database. Tests drop and recreate it.',
    );
  }
  return url;
}

export function databaseName(url: URL): string {
  return decodeURIComponent(url.pathname.slice(1));
}
