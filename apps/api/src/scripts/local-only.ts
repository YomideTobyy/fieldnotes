/**
 * True only for a database on this computer. Development helpers that write
 * test accounts (pnpm seed:dev) refuse to run anywhere else, so a mistyped
 * DATABASE_URL can never put a known account into a real server's database.
 */
export function isLocalDatabase(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  try {
    const url = new URL(databaseUrl);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return false;
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}
