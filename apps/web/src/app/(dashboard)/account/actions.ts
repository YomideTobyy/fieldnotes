'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import * as commands from '../../../lib/account-commands';
import { loginPageUrl } from '../../../lib/auth-flow';
import type { CommandResult } from '../../../lib/form-commands';
import { requireUser, services } from '../../../lib/server';

// Server actions for your own account (Phase 9). Each checks the session
// itself; the API acts on the signed-in person only.

export type AccountFormState =
  | { ok: true; message: string }
  | { ok: false; message: string; issues: { path: string; message: string }[] }
  | null;

function settle<T extends object>(result: CommandResult<T>): CommandResult<T> {
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

const asState = (result: CommandResult, okMessage: string): AccountFormState =>
  result.ok ? { ok: true, message: okMessage } : 'message' in result ? result : null;

export async function renameAction(_previous: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const { accessToken } = await requireUser();
  const result = settle(await commands.renameMe(services().api, accessToken, formData.get('name')));
  if (result.ok) revalidatePath('/', 'layout'); // the name in the top bar
  return asState(result, 'Saved.');
}

export async function changePasswordAction(_previous: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const { accessToken } = await requireUser();
  const result = settle(
    await commands.changeMyPassword(services().api, accessToken, {
      currentPassword: formData.get('currentPassword'),
      newPassword: formData.get('newPassword'),
      repeatPassword: formData.get('repeatPassword'),
    }),
  );
  return result.ok
    ? { ok: true, message: `Password changed. ${commands.signedOutText(result.signedOut)} You stay signed in here.` }
    : asState(result, '');
}

export async function signOutOthersAction(_previous: AccountFormState): Promise<AccountFormState> {
  const { accessToken } = await requireUser();
  const result = settle(await commands.signOutOthers(services().api, accessToken));
  return result.ok ? { ok: true, message: commands.signedOutText(result.signedOut) } : asState(result, '');
}

export async function leaveProjectAction(projectId: string, _previous: AccountFormState): Promise<AccountFormState> {
  const { accessToken } = await requireUser();
  const result = settle(await commands.leaveProject(services().api, accessToken, projectId));
  if (result.ok) {
    revalidatePath('/', 'layout'); // the project switcher
    redirect('/account?left=1');
  }
  return asState(result, '');
}
