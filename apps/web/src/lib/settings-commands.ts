import {
  confirmEmailChangeSchema,
  emailChangeTokenStatusSchema,
  requestEmailChangeSchema,
  resetTokenSchema,
  undoEmailTokenStatusSchema,
  updatePlatformAiSchema,
  updatePreferencesSchema,
  updateProjectAiSchema,
  type EmailChanged,
  type EmailChangeTokenStatus,
  type EmailChangeUndone,
  type UndoEmailTokenStatus,
} from '@fieldnotes/shared';
import { z } from 'zod';
import { english, type T } from '../i18n/translate';
import { ApiUnavailableError, type ApiClient, type ApiReply } from './api';
import { failure, type CommandResult } from './form-commands';

// Phase 10: preferences, changing your email address, and the AI switches.
// As in the other command files: check the input, send it, report what the API said.

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const uuid = z.uuid();

/** Null when the API can't be reached or answers "not now" (the client throws then): these pages keep their link and say "try again". */
const orUnavailable = (call: Promise<ApiReply>): Promise<ApiReply | null> =>
  call.catch((error: unknown) => {
    if (error instanceof ApiUnavailableError) return null;
    throw error;
  });

const invalid = (error: z.ZodError, t: T) => ({
  ok: false as const,
  message: t('account.pleaseFixProblemsMarkedBelow'),
  issues: error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
});

/** An empty time zone means "the one of the device". */
export async function savePreferences(
  api: ApiClient,
  token: string,
  input: { timeZone: unknown; dateFormat: unknown; theme: unknown; textSize: unknown; language: unknown },
  t: T = english,
): Promise<CommandResult> {
  const parsed = updatePreferencesSchema.safeParse({ ...input, timeZone: input.timeZone === '' ? null : input.timeZone });
  if (!parsed.success) return invalid(parsed.error, t);
  const reply = await api.send('PATCH', '/me/preferences', token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}

export async function requestEmailChange(
  api: ApiClient,
  token: string,
  input: { newEmail: unknown; currentPassword: unknown },
  t: T = english,
): Promise<CommandResult> {
  const parsed = requestEmailChangeSchema.safeParse({ newEmail: text(input.newEmail), currentPassword: text(input.currentPassword) });
  if (!parsed.success) return invalid(parsed.error, t);
  const reply = await api.send('POST', '/me/email-change', token, parsed.data);
  return reply.status === 202 ? { ok: true } : failure(reply, t);
}

export async function cancelEmailChange(api: ApiClient, token: string, t: T = english): Promise<CommandResult> {
  const reply = await api.send('DELETE', '/me/email-change', token);
  return reply.status === 204 ? { ok: true } : failure(reply, t);
}

/** Is this confirmation link still good? Anything odd counts as "no". */
export async function checkEmailChangeLink(
  api: ApiClient,
  changeToken: unknown,
  clientIp: string | null,
): Promise<EmailChangeTokenStatus | 'rate_limited'> {
  const parsed = resetTokenSchema.safeParse(changeToken);
  if (!parsed.success) return { valid: false };
  const reply = await api.publicPost('/auth/confirm-email/check', { token: parsed.data }, clientIp);
  if (reply.status === 429) return 'rate_limited';
  const status = emailChangeTokenStatusSchema.safeParse(reply.body);
  return reply.status === 200 && status.success ? status.data : { valid: false };
}

/** Switches the address: the link from the email, and the account's password. */
export async function confirmEmailChange(
  api: ApiClient,
  changeToken: unknown,
  currentPassword: unknown,
  clientIp: string | null,
  t: T = english,
): Promise<CommandResult<{ changed: EmailChanged }>> {
  if (!resetTokenSchema.safeParse(changeToken).success) {
    return { ok: false, message: t('resetPassword.thisLinkNotCompleteCopy'), issues: [] };
  }
  const parsed = confirmEmailChangeSchema.safeParse({ token: changeToken, currentPassword: text(currentPassword) });
  if (!parsed.success) return invalid(parsed.error, t);
  const reply = await orUnavailable(api.publicPost('/auth/confirm-email', parsed.data, clientIp));
  if (!reply) return { ok: false, message: t('emailChange.notNow'), issues: [] };
  if (reply.status === 200) return { ok: true, changed: reply.body as EmailChanged };
  if (reply.status === 429) return { ok: false, message: t('resetPassword.tooManyAttemptsPleaseWait'), issues: [] };
  return failure(reply, t) as CommandResult<{ changed: EmailChanged }>;
}

/** "Lock this change now" on your Account page: the previous address can't undo it any more. */
export async function lockEmailChange(api: ApiClient, token: string, t: T = english): Promise<CommandResult> {
  const reply = await api.send('POST', '/me/email-change/lock', token);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}

export type LockOutcome = 'locked' | 'too_early' | 'failed';

/** The same on the page that just confirmed the change, with the token that page was given. `too_early`: less than 24 hours after the undo link was sent. */
export async function lockEmailChangeWithToken(api: ApiClient, lockToken: unknown, clientIp: string | null): Promise<LockOutcome> {
  const parsed = resetTokenSchema.safeParse(lockToken);
  if (!parsed.success) return 'failed';
  const reply = await orUnavailable(api.publicPost('/auth/confirm-email/lock', { token: parsed.data }, clientIp));
  if (reply?.status === 204) return 'locked';
  return reply?.status === 409 ? 'too_early' : 'failed';
}

/** Is this undo link still good? Anything odd counts as "no". */
export async function checkUndoEmailLink(
  api: ApiClient,
  undoToken: unknown,
  clientIp: string | null,
): Promise<UndoEmailTokenStatus | 'rate_limited'> {
  const parsed = resetTokenSchema.safeParse(undoToken);
  if (!parsed.success) return { valid: false };
  const reply = await api.publicPost('/auth/undo-email-change/check', { token: parsed.data }, clientIp);
  if (reply.status === 429) return 'rate_limited';
  const status = undoEmailTokenStatusSchema.safeParse(reply.body);
  return reply.status === 200 && status.success ? status.data : { valid: false };
}

/** Undoes an email change with the link sent to the previous address. */
export async function undoEmailChange(
  api: ApiClient,
  undoToken: unknown,
  clientIp: string | null,
  t: T = english,
): Promise<{ ok: true; undone: EmailChangeUndone } | { ok: false; message: string }> {
  const parsed = resetTokenSchema.safeParse(undoToken);
  if (!parsed.success) return { ok: false, message: t('resetPassword.thisLinkNotCompleteCopy') };
  const reply = await orUnavailable(api.publicPost('/auth/undo-email-change', { token: parsed.data }, clientIp));
  if (!reply) return { ok: false, message: t('emailUndo.notNow') };
  if (reply.status === 200) return { ok: true, undone: reply.body as EmailChangeUndone };
  if (reply.status === 429) return { ok: false, message: t('resetPassword.tooManyAttemptsPleaseWait') };
  if (reply.status === 400) return { ok: false, message: t('emailUndo.linkInvalid') };
  const result = failure(reply, t);
  return { ok: false, message: !result.ok && 'message' in result ? result.message : t('resetPassword.pleaseTryAgain') };
}

/** The platform owner's AI switch and/or the daily limit for each project. */
export async function updatePlatformAi(
  api: ApiClient,
  token: string,
  input: { enabled?: unknown; dailyLimit?: unknown },
  t: T = english,
): Promise<CommandResult> {
  const parsed = updatePlatformAiSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error, t);
  const reply = await api.send('PATCH', '/admin/ai', token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}

/** A research lead turns AI themes on (with the tick, for the service the page named) or off. */
export async function updateProjectAi(
  api: ApiClient,
  token: string,
  projectId: unknown,
  input: { enabled: true; provider: unknown; confirmed: unknown } | { enabled: false },
  t: T = english,
): Promise<CommandResult> {
  if (!uuid.safeParse(projectId).success) return { ok: false, message: t('projects.unknownProject'), issues: [] };
  const parsed = updateProjectAiSchema.safeParse(input);
  if (!parsed.success) {
    const tick = input.enabled && input.confirmed !== true;
    return { ok: false, message: t(tick ? 'aiSwitch.tickFirst' : 'account.pleaseFixProblemsMarkedBelow'), issues: [] };
  }
  const reply = await api.send('PUT', `/projects/${projectId}/ai`, token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}
