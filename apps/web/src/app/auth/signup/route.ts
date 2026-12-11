import { NextResponse, type NextRequest } from 'next/server';
import { isSameOrigin, SESSION_COOKIE, sessionCookieOptions, signUp } from '../../../lib/auth-flow';
import { webEnv } from '../../../lib/env';
import { redirectTo } from '../../../lib/redirect';
import { clientAddress } from '../../../lib/client-address';
import { services } from '../../../lib/server';

/** The sign-up form posts here (a plain HTML form). On success: signed in, on the home page. */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request.headers)) {
    return new NextResponse('Forbidden: this form must be sent from the FieldNotes sign-up page.', { status: 403 });
  }
  const form = await request.formData();
  const outcome = await signUp(
    { email: form.get('email'), password: form.get('password'), name: form.get('name') },
    { ...services(), clientIp: clientAddress(request.headers) },
  );
  if (!outcome.ok) {
    return redirectTo(`/signup?${new URLSearchParams({ error: outcome.error })}`);
  }
  const response = redirectTo(outcome.next);
  response.cookies.set(SESSION_COOKIE, outcome.sessionId, sessionCookieOptions(webEnv().cookieSecure));
  return response;
}
