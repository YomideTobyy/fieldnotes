import { webEnv } from './env';

/**
 * The dashboard's own public address, for links people open later (Phase 9:
 * password reset links). PUBLIC_WEB_URL when set (required in production);
 * otherwise, in development, the address the browser used to reach us.
 */
export function dashboardAddress(headers: Headers, configured: string | null = webEnv().publicWebUrl): string {
  if (configured) return configured;
  const host = headers.get('x-forwarded-host') ?? headers.get('host') ?? 'localhost:3001';
  const proto = headers.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}
