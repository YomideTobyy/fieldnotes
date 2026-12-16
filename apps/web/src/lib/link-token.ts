import { tokenFromResetHash } from '@fieldnotes/shared';

/**
 * Takes the secret of an emailed link out of the address bar, and gives it to
 * the page. It is the part after "#", which browsers never send to a server;
 * it shouldn't stay on the screen or in the browser's history either.
 *
 * Twice, on purpose. Next.js remembers the page's address itself, and writes
 * it back whenever it refreshes the page (on a first visit: always, because of
 * the time zone). While the page is starting, it doesn't notice a change made
 * here yet, so the secret would come back. So: out of sight at once, and again
 * as soon as Next.js is listening, before anything is asked of the server.
 */
export async function takeLinkToken(): Promise<string | null> {
  const token = tokenFromResetHash(window.location.hash);
  // With its own state, Next.js takes this for one of its own changes...
  window.history.replaceState(window.history.state, '', window.location.pathname);
  await new Promise((resolve) => setTimeout(resolve, 0));
  // ...without it, for a new address to remember.
  window.history.replaceState(null, '', window.location.pathname);
  return token;
}
