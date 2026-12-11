import { isIP } from 'node:net';

/**
 * The visitor's address, to pass on to the API for its per-person rate limits
 * (sign-in, sign-up, session refresh). Without it, every dashboard visitor
 * would look like the dashboard server itself and share one allowance, so
 * anyone could lock everyone out of the dashboard.
 *
 * In production only Nginx can reach this server, and Nginx REPLACES
 * X-Forwarded-For with the address it sees, so the value is trustworthy; the
 * API trusts it only from Docker's private network (TRUST_PROXY). Locally the
 * API trusts no proxy (TRUST_PROXY empty), so a made-up header changes nothing.
 * The last entry is used, and only if it is an IP address.
 */
export function clientAddress(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for');
  if (!forwarded) return null;
  const last = forwarded.split(',').pop()?.trim() ?? '';
  return isIP(last) ? last : null;
}
