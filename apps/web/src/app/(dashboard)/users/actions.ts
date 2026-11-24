'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../lib/auth-flow';
import type { CommandResult } from '../../../lib/form-commands';
import { requireAdmin, services } from '../../../lib/server';
import * as commands from '../../../lib/user-commands';

// Server actions for user management. Each checks the session itself; the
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
      role: formData.get('role'),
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
      role: formData.get('role'),
    }),
  );
  return asState(result, 'Saved.');
}

export async function resetPasswordAction(userId: string, _previous: UserFormState, formData: FormData): Promise<UserFormState> {
  const { accessToken } = await requireAdmin();
  const result = settle(await commands.resetPassword(services().api, accessToken, userId, formData.get('password')));
  return asState(result, 'Password changed. All of this user\'s sessions have ended: they sign in again with the new password.');
}

export async function replaceJoinCodeAction() {
  const { accessToken } = await requireAdmin();
  return settle(await commands.replaceJoinCode(services().api, accessToken));
}

export async function turnOffJoinCodeAction() {
  const { accessToken } = await requireAdmin();
  return settle(await commands.turnOffJoinCode(services().api, accessToken));
}

export async function setActiveAction(userId: string, active: boolean) {
  const { accessToken } = await requireAdmin();
  return settle(await commands.setActive(services().api, accessToken, userId, active));
}
