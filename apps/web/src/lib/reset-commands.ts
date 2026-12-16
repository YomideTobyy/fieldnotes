import { forgotPasswordSchema, newPasswordSchema, resetLinkResponseSchema, resetLinkUrl, resetTokenSchema, resetTokenStatusSchema, type ResetTokenStatus } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient, ApiReply } from './api';
import { failure, type CommandResult } from './form-commands';
import { english, type T } from '../i18n/translate';

// Password recovery (Phase 9), as plain functions wrapped by server actions.
// A research lead's link: the API makes the token; the dashboard turns it
// into a link (its own address + "#token=..."), shown once to that lead.
// The platform owner gets no link at all (Phase 9g), only "Send reset email".

const uuid = z.uuid();
const text = (value: unknown) => (typeof value === 'string' ? value : '');

export type ResetLink = { url: string; expiresAt: string };

function linkFrom(reply: ApiReply, publicWebUrl: string, t: T = english): CommandResult<ResetLink> {
  if (reply.status !== 201) return failure(reply, t) as CommandResult<ResetLink>;
  const made = resetLinkResponseSchema.parse(reply.body);
  return { ok: true, url: resetLinkUrl(publicWebUrl, made.token), expiresAt: made.expiresAt };
}

/** A research lead: a link for a field worker of their project. */
export async function makeLeadResetLink(
  api: ApiClient,
  token: string,
  projectId: unknown,
  userId: unknown,
  publicWebUrl: string,
  t: T = english,
): Promise<CommandResult<ResetLink>> {
  if (!uuid.safeParse(projectId).success || !uuid.safeParse(userId).success) {
    return { ok: false, message: t('resetPassword.unknownPerson'), issues: [] };
  }
  return linkFrom(await api.send('POST', `/projects/${projectId}/members/${userId}/reset-link`, token), publicWebUrl, t);
}

/**
 * The platform owner's "Send reset email" (Phase 9g): the normal reset email
 * goes to the account's own address. Nothing about the link comes back.
 */
export async function sendResetEmail(api: ApiClient, token: string, userId: unknown, t: T = english): Promise<CommandResult<{ message: string }>> {
  if (!uuid.safeParse(userId).success) return { ok: false, message: t('resetPassword.unknownUser'), issues: [] };
  const reply = await api.send('POST', `/users/${userId}/send-reset-email`, token);
  if (reply.status !== 202) return failure(reply, t) as CommandResult<{ message: string }>;
  return { ok: true, message: String((reply.body as { message?: unknown }).message ?? t('resetPassword.sent')) };
}

/** Is this link still good? Anything odd counts as "no". */
export async function checkResetLink(api: ApiClient, resetToken: unknown, clientIp: string | null): Promise<ResetTokenStatus | 'rate_limited'> {
  const parsed = resetTokenSchema.safeParse(resetToken);
  if (!parsed.success) return { valid: false };
  const reply = await api.publicPost('/auth/reset-password/check', { token: parsed.data }, clientIp);
  if (reply.status === 429) return 'rate_limited';
  const status = resetTokenStatusSchema.safeParse(reply.body);
  return reply.status === 200 && status.success ? status.data : { valid: false };
}

/** Chooses a new password with a link. */
export async function resetWithLink(
  api: ApiClient,
  resetToken: unknown,
  input: { password: unknown; repeatPassword: unknown },
  clientIp: string | null,
  t: T = english,
): Promise<CommandResult> {
  const tokenOk = resetTokenSchema.safeParse(resetToken);
  if (!tokenOk.success) return { ok: false, message: t('resetPassword.thisLinkNotCompleteCopy'), issues: [] };
  const password = newPasswordSchema.safeParse(text(input.password));
  if (!password.success) {
    return {
      ok: false,
      message: t('resetPassword.pleaseFixProblemMarkedBelow'),
      issues: password.error.issues.map((i) => ({ path: 'password', message: i.message })),
    };
  }
  if (text(input.repeatPassword) !== password.data) {
    return {
      ok: false,
      message: t('resetPassword.pleaseFixProblemMarkedBelow'),
      issues: [{ path: 'repeatPassword', message: t('resetPassword.twoPasswordsNotSame') }],
    };
  }
  const reply = await api.publicPost('/auth/reset-password', { token: tokenOk.data, password: password.data }, clientIp);
  if (reply.status === 204) return { ok: true };
  if (reply.status === 429) return { ok: false, message: t('resetPassword.tooManyAttemptsPleaseWait'), issues: [] };
  return failure(reply, t);
}

/**
 * "Forgot password?" by email. The answer never says whether the account
 * exists; only a missing feature or too many requests are reported.
 */
export async function requestResetEmail(api: ApiClient, email: unknown, clientIp: string | null, t: T = english): Promise<CommandResult<{ message: string }>> {
  const parsed = forgotPasswordSchema.safeParse({ email: text(email) });
  if (!parsed.success) {
    return { ok: false, message: t('resetPassword.pleaseFixProblemMarkedBelow'), issues: [{ path: 'email', message: t('resetPassword.typeYourEmailAddress') }] };
  }
  const reply = await api.publicPost('/auth/forgot-password', parsed.data, clientIp);
  if (reply.status === 202) return { ok: true, message: t('forgotPassword.linkSentIfAccountExists') };
  if (reply.status === 429) return { ok: false, message: t('resetPassword.tooManyRequestsFromHere'), issues: [] };
  return failure(reply, t) as CommandResult<{ message: string }>;
}

/** The platform owner's test email (to their own address). */
export async function sendTestEmail(api: ApiClient, token: string, t: T = english): Promise<CommandResult<{ sentTo: string }>> {
  const reply = await api.send('POST', '/users/test-email', token);
  if (reply.status !== 202) return failure(reply, t) as CommandResult<{ sentTo: string }>;
  return { ok: true, sentTo: String((reply.body as { sentTo?: unknown }).sentTo ?? '') };
}
