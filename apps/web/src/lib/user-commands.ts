import { updateUserSchema } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';
import { english, type T } from '../i18n/translate';

// Account management (the platform owner's "Accounts" pages), as plain
// functions wrapped by server actions. Phase 9g: nothing here makes an
// account with a password or sets one; people sign up themselves. Every argument is checked here; the API
// checks again and enforces its own rules (never deactivate yourself, always
// keep one active platform owner). Roles are per project now, not per account.

const userIdSchema = z.uuid();

const issuesOf = (error: z.ZodError) =>
  error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export async function updateUser(
  api: ApiClient,
  token: string,
  userId: unknown,
  input: { name: unknown },
  t: T = english,
): Promise<CommandResult> {
  if (!userIdSchema.safeParse(userId).success) return { ok: false, message: t('accounts.unknownUser'), issues: [] };
  const parsed = updateUserSchema.safeParse({ name: text(input.name) });
  if (!parsed.success) return { ok: false, message: t('accounts.pleaseFixProblemsMarkedBelow'), issues: issuesOf(parsed.error) };
  const reply = await api.send('PATCH', `/users/${userId}`, token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}

export async function setActive(api: ApiClient, token: string, userId: unknown, active: unknown, t: T = english): Promise<CommandResult> {
  if (!userIdSchema.safeParse(userId).success || typeof active !== 'boolean') {
    return { ok: false, message: t('accounts.unknownUser'), issues: [] };
  }
  const reply = await api.send('POST', `/users/${userId}/${active ? 'reactivate' : 'deactivate'}`, token);
  return reply.status === 200 ? { ok: true } : failure(reply, t);
}
