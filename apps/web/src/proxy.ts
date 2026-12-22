import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from './lib/auth-flow';
import { redirectToFromProxy } from './lib/redirect';

/**
 * A quick first check before any page renders: without a session cookie,
 * go to the login page (and come back afterwards). The real check, with the
 * API, happens in every page (requireAdmin): a cookie alone proves nothing.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.next();
  }
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  const login = next === '/' ? '/login' : `/login?${new URLSearchParams({ next })}`;
  return redirectToFromProxy(login, request.headers, request.nextUrl.protocol);
}

export const config = {
  // Everything except the login, sign-up, password recovery, email confirmation and email undo pages, the auth handlers, Next's own files
  // and the brand pictures (icons, manifest, the picture for shared links: a browser or a chat app fetches them without signing in).
  matcher: [
    '/((?!login|signup|reset-password|forgot-password|confirm-email|undo-email-change|auth/|_next/static|_next/image|favicon\\.ico|icon\\.svg|icon\\.png|apple-icon\\.png|opengraph-image\\.png|manifest\\.webmanifest|brand/|icons/).*)',
  ],
};
