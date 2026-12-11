import { NextResponse, type NextRequest } from 'next/server';
import { isSameOrigin, loginPageUrl, SESSION_COOKIE, sessionCookieOptions, signIn } from '../../../lib/auth-flow';
import { webEnv } from '../../../lib/env';
import { redirectTo } from '../../../lib/redirect';
import { clientAddress } from '../../../lib/client-address';
import { services } from '../../../lib/server';

/**
 * The login form posts here (a plain HTML form: it works without JavaScript).
 * On success: the session cookie, then the page the admin wanted. Otherwise
 * back to the login page with an error code.
 */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request.headers)) {
    return new NextResponse('Forbidden: this form must be sent from the FieldNotes login page.', { status: 403 });
  }
  const form = await request.formData();
  const outcome = await signIn(
    { email: form.get('email'), password: form.get('password'), next: form.get('next') },
    { ...services(), clientIp: clientAddress(request.headers) },
  );
  // 303: "see other" - the browser follows it with a GET (no form re-post on reload).
  if (!outcome.ok) {
    return redirectTo(loginPageUrl(outcome.error, outcome.next));
  }
  const response = redirectTo(outcome.next);
  response.cookies.set(SESSION_COOKIE, outcome.sessionId, sessionCookieOptions(webEnv().cookieSecure));
  return response;
}
