'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ResetLinkResult } from '../../../components/reset-link-button';
import { loginPageUrl } from '../../../lib/auth-flow';
import { dashboardAddress } from '../../../lib/dashboard-address';
import type { CommandResult } from '../../../lib/form-commands';
import { makeOwnerResetLink, sendTestEmail } from '../../../lib/reset-commands';
import { requireAdmin, services } from '../../../lib/server';
import * as commands from '../../../lib/user-commands';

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

export async function createUserAction(_previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const { accessToken } = await requireAdmin();
  const result = settle(
    await commands.createUser(services().api, accessToken, {
      email: formData.get('email'),
      name: formData.get('name'),
      password: formData.get('password'),
    }),
  );
  if (result.ok) redirect(`/users/${result.user.id}?created=1`);
  return asState(result, '');
}

export async function updateUserAction(userId: string, _previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const { accessToken } = await requireAdmin();
  const result = settle(
    await commands.updateUser(services().api, accessToken, userId, {
      name: formData.get('name'),
    }),
  );
  return asState(result, 'Saved.');
}

export async function resetPasswordAction(userId: string, _previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const { accessToken } = await requireAdmin();
  const result = settle(await commands.resetPassword(services().api, accessToken, userId, formData.get('password')));
  return asState(result, 'Password changed. All of this user\'s sessions have ended: they sign in again with the new password.');
}

export async function setActiveAction(userId: string, active: boolean) {
  const { accessToken } = await requireAdmin();
  return settle(await commands.setActive(services().api, accessToken, userId, active));
}

/** Phase 9: a one-time password reset link for any account (shown once; recorded). */
export async function ownerResetLinkAction(userId: string): Promise<ResetLinkResult> {
  const { accessToken } = await requireAdmin();
  const result = await makeOwnerResetLink(services().api, accessToken, userId, dashboardAddress(await headers()));
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result.ok ? { ok: true, url: result.url, expiresAt: result.expiresAt } : { ok: false, message: 'message' in result ? result.message : '' };
}

/** Phase 9: "Send test email" (to the platform owner's own address). */
export async function testEmailAction(): Promise<{ ok: true } | { ok: false; message: string }> {
  const { accessToken } = await requireAdmin();
  const result = await sendTestEmail(services().api, accessToken);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) return { ok: true };
  return { ok: false, message: 'message' in result ? result.message : '' };
}
