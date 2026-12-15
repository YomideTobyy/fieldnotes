import { changePasswordSchema, type SignedOutElsewhere } from '@fieldnotes/shared';
import { OfflineError, type AccountReply } from '../api/client';
import type { Session } from './session';

// Your own account from the phone (Phase 9): password, other devices, leaving
// a project. (Your name is changed through the session, which keeps it.)
// Each needs a connection; nothing here is queued for later.

export type AccountOutcome<T> =
  | { ok: true; value: T }
  /** `field`: the box the problem is about (currentPassword, newPassword, repeatPassword, name). */
  | { ok: false; title: string; detail: string; field?: string };

/** Runs one account call and turns every way it can end into words for the screen. */
export async function runAccountCall<T>(
  call: () => Promise<AccountReply<T> | null>,
  what: string,
): Promise<AccountOutcome<T>> {
  let reply: AccountReply<T> | null;
  try {
    reply = await call();
  } catch (error) {
    if (error instanceof OfflineError) {
      return { ok: false, title: "Can't reach the server", detail: `${what} needs a connection. Try again when you have one.` };
    }
    return { ok: false, title: 'Something went wrong', detail: (error as Error).message };
  }
  if (reply === null) {
    return { ok: false, title: 'Signed out', detail: 'Your session has ended. Please sign in again.' };
  }
  if (reply.ok) return { ok: true, value: reply.value };
  if (reply.status === 429) {
    return { ok: false, title: 'Too many attempts', detail: 'Please wait a few minutes and try again.' };
  }
  const issue = reply.issues[0];
  return {
    ok: false,
    title: issue ? issue.message : "The server didn't accept this",
    detail: issue ? reply.message : reply.message,
    ...(issue ? { field: issue.path } : {}),
  };
}

export async function changePassword(
  session: Session,
  input: { currentPassword: string; newPassword: string; repeatPassword: string },
): Promise<AccountOutcome<SignedOutElsewhere>> {
  const parsed = changePasswordSchema.safeParse({ currentPassword: input.currentPassword, newPassword: input.newPassword });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { ok: false, title: issue.message, detail: 'Please fix it and try again.', field: issue.path.map(String).join('.') };
  }
  if (input.repeatPassword !== parsed.data.newPassword) {
    return {
      ok: false,
      title: 'The two new passwords are not the same',
      detail: 'Type the new password twice, the same both times.',
      field: 'repeatPassword',
    };
  }
  return runAccountCall(
    () => session.authorized((api, token) => api.changePassword(token, parsed.data.currentPassword, parsed.data.newPassword)),
    'Changing your password',
  );
}

export function signOutOthers(session: Session): Promise<AccountOutcome<SignedOutElsewhere>> {
  return runAccountCall(() => session.authorized((api, token) => api.signOutOthers(token)), 'Signing out other devices');
}

export function leaveProject(session: Session, projectId: string): Promise<AccountOutcome<null>> {
  return runAccountCall(() => session.authorized((api, token) => api.leaveProject(token, projectId)), 'Leaving a project');
}

/** "Signed out of 2 other devices." */
export function signedOutText(count: number): string {
  if (count === 0) return 'You were not signed in anywhere else.';
  return `Signed out of ${count} other ${count === 1 ? 'device' : 'devices'}.`;
}
