'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../lib/auth-flow';
import type { CommandResult } from '../../../lib/form-commands';
import { sendResetEmail, sendTestEmail } from '../../../lib/reset-commands';
import { requireAdmin, services } from '../../../lib/server';
import { updatePlatformAi } from '../../../lib/settings-commands';
import * as commands from '../../../lib/user-commands';
import { getT } from '../../../i18n/server';

// Server actions for account management (platform owner only; the API checks). Each checks the session itself; the
// commands check every argument; the API enforces the admin rules.

export type UserFormState =
  | { ok: true; message: string }
  | { ok: false; message: string; issues: { path: string; message: string }[] }
  | null;

function settle<T extends object>(result: CommandResult<T>): CommandResult<T> {
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

const asState = (result: CommandResult, okMessage: string): UserFormState =>
  result.ok ? { ok: true, message: okMessage } : 'message' in result ? result : null;

export async function updateUserAction(userId: string, _previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const t = await getT();
  const { accessToken } = await requireAdmin();
  const result = settle(
    await commands.updateUser(services().api, accessToken, userId, {
      name: formData.get('name'),
    }, t),
  );
  return asState(result, t('accounts.saved'));
}

export async function setActiveAction(userId: string, active: boolean) {
  const t = await getT();
  const { accessToken } = await requireAdmin();
  return settle(await commands.setActive(services().api, accessToken, userId, active, t));
}

/**
 * Phase 9g: "Send reset email". The normal reset email goes to the account's
 * own address; the platform owner never sees the link.
 */
export async function sendResetEmailAction(userId: string): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const t = await getT();
  const { accessToken } = await requireAdmin();
  const result = await sendResetEmail(services().api, accessToken, userId, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: 'message' in result ? result.message : '' };
}

/** Phase 9: "Send test email" (to the platform owner's own address). */
export async function testEmailAction(): Promise<{ ok: true } | { ok: false; message: string }> {
  const t = await getT();
  const { accessToken } = await requireAdmin();
  const result = await sendTestEmail(services().api, accessToken, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) return { ok: true };
  return { ok: false, message: 'message' in result ? result.message : '' };
}

/** Phase 10: the server's AI switch. The API refuses anyone but the platform owner, and "on" without a key. */
export async function setPlatformAiAction(enabled: boolean) {
  const { accessToken } = await requireAdmin();
  return settle(await updatePlatformAi(services().api, accessToken, { enabled }, await getT()));
}

export async function setDailyLimitAction(_previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const t = await getT();
  const { accessToken } = await requireAdmin();
  const result = settle(await updatePlatformAi(services().api, accessToken, { dailyLimit: Number(formData.get('dailyLimit')) }, t));
  if (result.ok) revalidatePath('/users');
  return asState(result, t('aiPlatform.limitSaved'));
}
