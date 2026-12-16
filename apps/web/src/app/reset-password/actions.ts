'use server';

import type { ResetTokenStatus } from '@fieldnotes/shared';
import { headers } from 'next/headers';
import { clientAddress } from '../../lib/client-address';
import * as commands from '../../lib/reset-commands';
import { services } from '../../lib/server';
import { getT } from '../../i18n/server';

// The reset-password page needs no sign-in: the link is the credential. The
// visitor's address is passed on, so the API's per-address limits apply.

export type ResetFormState =
  | { ok: true }
  | { ok: false; message: string; issues: { path: string; message: string }[] }
  | null;

export async function checkResetAction(token: string): Promise<ResetTokenStatus | 'rate_limited'> {
  return commands.checkResetLink(services().api, token, clientAddress(await headers()));
}

export async function resetPasswordAction(token: string, _previous: ResetFormState, formData: FormData): Promise<ResetFormState> {
  const t = await getT();
  const result = await commands.resetWithLink(
    services().api,
    token,
    { password: formData.get('password'), repeatPassword: formData.get('repeatPassword') },
    clientAddress(await headers()),
    t,
  );
  if (result.ok) return { ok: true };
  return 'message' in result ? result : { ok: false, message: t('resetPassword.pleaseTryAgain'), issues: [] };
}
