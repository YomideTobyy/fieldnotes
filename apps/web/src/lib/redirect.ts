import { NextResponse } from 'next/server';

/**
 * A redirect to a path on this site, as a relative Location header.
 *
 * NextResponse.redirect() needs a full URL, built from the server's own idea
 * of its address (e.g. "localhost"). If the browser used another name for
 * the same server ("127.0.0.1", or the public name behind a proxy), that
 * would send it to a different site, where its session cookie doesn't exist.
 * A relative Location keeps the browser on the address it is using.
 *
 * 303 after a form post (follow with GET); 307 otherwise.
 */
export function redirectTo(path: string, status: 303 | 307 = 303): NextResponse {
  return new NextResponse(null, { status, headers: { location: path } });
}

/**
 * The same, for the proxy (which only accepts a full URL): built from the
 * address the browser itself used (its Host header), for the same reason.
 */
export function redirectToFromProxy(path: string, headers: Headers, protocol: string): NextResponse {
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  const scheme = headers.get('x-forwarded-proto') ?? protocol.replace(/:$/, '');
  if (!host) return redirectTo(path, 307);
  return NextResponse.redirect(new URL(path, `${scheme}://${host}`), 307);
}
