// A path on this site, and nothing else: used after signing in, and by
// pages that move on after a change (no server code here: client components use it too).

/**
 * Where to go after signing in: only a path on this site. "//evil.example"
 * or "https://evil.example" would send a freshly signed-in admin elsewhere.
 */
export function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  try {
    const url = new URL(value, 'http://placeholder.invalid');
    return url.host === 'placeholder.invalid' ? `${url.pathname}${url.search}` : '/';
  } catch {
    return '/';
  }
}
