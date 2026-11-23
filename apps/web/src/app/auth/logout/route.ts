import { NextResponse, type NextRequest } from 'next/server';
import { isSameOrigin, loginPageUrl, SESSION_COOKIE, sessionCookieOptions } from '../../../lib/auth-flow';
import { webEnv } from '../../../lib/env';
import { redirectTo } from '../../../lib/redirect';
import { services } from '../../../lib/server';

/** Ends the session here and at the API, and forgets the cookie. */
export async function POST(request: NextRequest) {
  // Without this, another site could sign admins out with a hidden form.
  if (!isSameOrigin(request.headers)) {
    return new NextResponse('Forbidden', { status: 403 });
  }
  const sessionId = request.cookies.get(SESSION_COOKIE)?.value;
  if (sessionId) {
    await services().store.destroy(sessionId);
  }
  const response = redirectTo(loginPageUrl('signed_out'));
  response.cookies.set(SESSION_COOKIE, '', { ...sessionCookieOptions(webEnv().cookieSecure), maxAge: 0 });
  return response;
}
