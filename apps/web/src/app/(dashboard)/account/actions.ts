'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import * as commands from '../../../lib/account-commands';
import { loginPageUrl } from '../../../lib/auth-flow';
import type { CommandResult } from '../../../lib/form-commands';
import { requireUser, services } from '../../../lib/server';
import * as settings from '../../../lib/settings-commands';
import { getT } from '../../../i18n/server';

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
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(await commands.renameMe(services().api, accessToken, formData.get('name'), t));
  if (result.ok) revalidatePath('/', 'layout'); // the name in the top bar
  return asState(result, t('account.saved'));
}

export async function changePasswordAction(_previous: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(
    await commands.changeMyPassword(services().api, accessToken, {
      currentPassword: formData.get('currentPassword'),
      newPassword: formData.get('newPassword'),
      repeatPassword: formData.get('repeatPassword'),
    }, t),
  );
  return result.ok
    ? { ok: true, message: t('account.passwordChangedSignedoutYouStay', { signedOut: commands.signedOutText(result.signedOut, t) }) }
    : asState(result, '');
}

export async function signOutOthersAction(_previous: AccountFormState): Promise<AccountFormState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(await commands.signOutOthers(services().api, accessToken, t));
  return result.ok ? { ok: true, message: commands.signedOutText(result.signedOut, t) } : asState(result, '');
}

export async function leaveProjectAction(projectId: string, _previous: AccountFormState): Promise<AccountFormState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(await commands.leaveProject(services().api, accessToken, projectId, t));
  if (result.ok) {
    revalidatePath('/', 'layout'); // the project switcher
    redirect('/account?left=1');
  }
  return asState(result, '');
}

export async function savePreferencesAction(_previous: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const { accessToken } = await requireUser();
  const result = settle(
    await settings.savePreferences(
      services().api,
      accessToken,
      {
        timeZone: formData.get('timeZone'),
        dateFormat: formData.get('dateFormat'),
        theme: formData.get('theme'),
        textSize: formData.get('textSize'),
        language: formData.get('language'),
      },
      await getT(),
    ),
  );
  if (result.ok) revalidatePath('/', 'layout'); // every page looks different now
  return asState(result, (await getT())('preferences.saved'));
}

/** Phase 10: the link goes to the new address; nothing changes until it is used. */
export async function requestEmailChangeAction(_previous: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(
    await settings.requestEmailChange(
      services().api,
      accessToken,
      { newEmail: formData.get('newEmail'), currentPassword: formData.get('currentPassword') },
      t,
    ),
  );
  if (result.ok) revalidatePath('/account');
  return asState(result, t('emailChange.sent'));
}

/** The previous address can't undo the change any more. */
export async function lockEmailChangeAction() {
  const { accessToken } = await requireUser();
  return settle(await settings.lockEmailChange(services().api, accessToken, await getT()));
}

export async function cancelEmailChangeAction() {
  const { accessToken } = await requireUser();
  return settle(await settings.cancelEmailChange(services().api, accessToken, await getT()));
}
