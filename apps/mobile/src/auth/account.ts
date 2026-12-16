import { changePasswordSchema, requestEmailChangeSchema, type EmailChangeStatus, type SignedOutElsewhere } from '@fieldnotes/shared';
import { OfflineError, type AccountReply } from '../api/client';
import type { Session } from './session';
import { t } from '../i18n';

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
      return { ok: false, title: t('account.canTReachServer'), detail: t('account.whatNeedsConnectionTryAgain', { what }) };
    }
    return { ok: false, title: t('account.somethingWentWrong'), detail: (error as Error).message };
  }
  if (reply === null) {
    return { ok: false, title: t('account.signedOut'), detail: t('account.yourSessionHasEndedPlease') };
  }
  if (reply.ok) return { ok: true, value: reply.value };
  if (reply.status === 429) {
    return { ok: false, title: t('account.tooManyAttempts'), detail: t('account.pleaseWaitFewMinutesTry') };
  }
  const issue = reply.issues[0];
  return {
    ok: false,
    title: issue ? issue.message : t('account.serverDidnTAcceptThis'),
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
    return { ok: false, title: issue.message, detail: t('account.pleaseFixTryAgain'), field: issue.path.map(String).join('.') };
  }
  if (input.repeatPassword !== parsed.data.newPassword) {
    return {
      ok: false,
      title: t('account.twoNewPasswordsNotSame'),
      detail: t('account.typeNewPasswordTwiceSame'),
      field: 'repeatPassword',
    };
  }
  return runAccountCall(
    () => session.authorized((api, token) => api.changePassword(token, parsed.data.currentPassword, parsed.data.newPassword)),
    t('account.changingYourPassword'),
  );
}

export function signOutOthers(session: Session): Promise<AccountOutcome<SignedOutElsewhere>> {
  return runAccountCall(() => session.authorized((api, token) => api.signOutOthers(token)), t('account.signingOutOtherDevices'));
}

export function leaveProject(session: Session, projectId: string): Promise<AccountOutcome<null>> {
  return runAccountCall(() => session.authorized((api, token) => api.leaveProject(token, projectId)), t('account.leavingProject'));
}

/** Changing your email address (Phase 10): whether this server can, and a change that is waiting. null: can't tell now. */
export async function emailChangeStatus(session: Session): Promise<EmailChangeStatus | null> {
  const reply = await session.authorized((api, token) => api.emailChange(token)).catch(() => null);
  return reply?.ok ? reply.value : null;
}

export async function requestEmailChange(
  session: Session,
  input: { newEmail: string; currentPassword: string },
): Promise<AccountOutcome<EmailChangeStatus>> {
  const parsed = requestEmailChangeSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { ok: false, title: issue.message, detail: t('emailChange.checkAddress'), field: issue.path.map(String).join('.') };
  }
  return runAccountCall(
    () => session.authorized((api, token) => api.requestEmailChange(token, parsed.data.newEmail, parsed.data.currentPassword)),
    t('emailChange.changing'),
  );
}

export function cancelEmailChange(session: Session): Promise<AccountOutcome<null>> {
  return runAccountCall(() => session.authorized((api, token) => api.cancelEmailChange(token)), t('emailChange.changing'));
}

/** "Signed out of 2 other devices." */
export function signedOutText(count: number): string {
  if (count === 0) return t('account.youWereNotSignedAnywhere');
  return t('account.signedOutCountOtherDevices', { count });
}
