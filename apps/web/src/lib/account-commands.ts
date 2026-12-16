import { changePasswordSchema, updateMeSchema, type SignedOutElsewhere } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';
import { english, type T } from '../i18n/translate';

// Your own account (Phase 9), as plain functions wrapped by server actions.
// They act on the signed-in person only: the API takes "who" from the access
// token, never from these arguments.

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const issuesOf = (error: z.ZodError) =>
  error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
const fix = (error: z.ZodError, t: T = english): CommandResult => ({
  ok: false,
  message: t('account.pleaseFixProblemsMarkedBelow'),
  issues: issuesOf(error),
});

export async function renameMe(api: ApiClient, token: string, name: unknown, t: T = english): Promise<CommandResult> {
  const parsed = updateMeSchema.safeParse({ name: text(name) });
  if (!parsed.success) return fix(parsed.error, t);
  const reply = await api.send('PATCH', '/me', token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}

export async function changeMyPassword(
  api: ApiClient,
  token: string,
  input: { currentPassword: unknown; newPassword: unknown; repeatPassword: unknown },
  t: T = english,
): Promise<CommandResult<SignedOutElsewhere>> {
  const parsed = changePasswordSchema.safeParse({
    currentPassword: text(input.currentPassword),
    newPassword: text(input.newPassword),
  });
  if (!parsed.success) return fix(parsed.error, t) as CommandResult<SignedOutElsewhere>;
  if (text(input.repeatPassword) !== parsed.data.newPassword) {
    return {
      ok: false,
      message: t('account.pleaseFixProblemMarkedBelow'),
      issues: [{ path: 'repeatPassword', message: t('account.twoNewPasswordsNotSame') }],
    };
  }
  const reply = await api.send('POST', '/me/password', token, parsed.data);
  if (reply.status !== 200) return failure(reply, t) as CommandResult<SignedOutElsewhere>;
  return { ok: true, signedOut: (reply.body as SignedOutElsewhere).signedOut };
}

export async function signOutOthers(api: ApiClient, token: string, t: T = english): Promise<CommandResult<SignedOutElsewhere>> {
  const reply = await api.send('POST', '/me/sign-out-others', token);
  if (reply.status !== 200) return failure(reply, t) as CommandResult<SignedOutElsewhere>;
  return { ok: true, signedOut: (reply.body as SignedOutElsewhere).signedOut };
}

export async function leaveProject(api: ApiClient, token: string, projectId: unknown, t: T = english): Promise<CommandResult> {
  if (!z.uuid().safeParse(projectId).success) return { ok: false, message: t('account.unknownProject'), issues: [] };
  const reply = await api.send('POST', `/projects/${projectId}/leave`, token);
  return reply.status === 204 ? { ok: true } : failure(reply, t);
}

/** "Signed out of 2 other devices." */
export function signedOutText(count: number, t: T = english): string {
  if (count === 0) return t('account.youWereNotSignedAnywhere');
  return t('account.signedOutCountOtherDevices', { count });
}
