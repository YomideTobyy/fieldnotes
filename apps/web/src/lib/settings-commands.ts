import {
  confirmEmailChangeSchema,
  emailChangeTokenStatusSchema,
  requestEmailChangeSchema,
  resetTokenSchema,
  updatePlatformAiSchema,
  updatePreferencesSchema,
  updateProjectAiSchema,
  type EmailChanged,
  type EmailChangeTokenStatus,
} from '@fieldnotes/shared';
import { z } from 'zod';
import { english, type T } from '../i18n/translate';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';

// Phase 10: preferences, changing your email address, and the AI switches.
// As in the other command files: check the input, send it, report what the API said.

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const uuid = z.uuid();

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
  const reply = await api.publicPost('/auth/confirm-email', parsed.data, clientIp);
  if (reply.status === 200) return { ok: true, changed: reply.body as EmailChanged };
  if (reply.status === 429) return { ok: false, message: t('resetPassword.tooManyAttemptsPleaseWait'), issues: [] };
  return failure(reply, t) as CommandResult<{ changed: EmailChanged }>;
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
