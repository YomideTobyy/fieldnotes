'use server';

import type { EmailChanged, EmailChangeTokenStatus } from '@fieldnotes/shared';
import { headers } from 'next/headers';
import { getT } from '../../i18n/server';
import { clientAddress } from '../../lib/client-address';
import { services } from '../../lib/server';
import * as settings from '../../lib/settings-commands';

// No sign-in needed (the link may be opened on another device). The visitor's
// address is passed on, so the API's per-address limits apply.

export type ConfirmEmailState =
  | { ok: true; changed: EmailChanged }
  | { ok: false; message: string; issues: { path: string; message: string }[] }
  | null;

export async function checkEmailLinkAction(token: string): Promise<EmailChangeTokenStatus | 'rate_limited'> {
  return settings.checkEmailChangeLink(services().api, token, clientAddress(await headers()));
}

/** "Lock this change now", on the page that confirmed it (from 24 hours after the undo link was sent). */
export async function lockConfirmedEmailAction(lockToken: string): Promise<settings.LockOutcome> {
  return settings.lockEmailChangeWithToken(services().api, lockToken, clientAddress(await headers()));
}

export async function confirmEmailAction(token: string, _previous: ConfirmEmailState, formData: FormData): Promise<ConfirmEmailState> {
  const t = await getT();
  const result = await settings.confirmEmailChange(
    services().api,
    token,
    formData.get('currentPassword'),
    clientAddress(await headers()),
    t,
  );
  if (result.ok) return { ok: true, changed: result.changed };
  return 'message' in result ? result : { ok: false, message: t('resetPassword.pleaseTryAgain'), issues: [] };
}
