'use server';

import type { UndoEmailTokenStatus } from '@fieldnotes/shared';
import { headers } from 'next/headers';
import { getT } from '../../i18n/server';
import { clientAddress } from '../../lib/client-address';
import { services } from '../../lib/server';
import * as settings from '../../lib/settings-commands';

// No sign-in: the link is the credential (whoever took the account may have
// changed the password). The visitor's address is passed on, so the API's
// per-address limits apply.

export type UndoEmailState = Awaited<ReturnType<typeof settings.undoEmailChange>> | null;

export async function checkUndoLinkAction(token: string): Promise<UndoEmailTokenStatus | 'rate_limited'> {
  return settings.checkUndoEmailLink(services().api, token, clientAddress(await headers()));
}

export async function undoEmailChangeAction(token: string): Promise<UndoEmailState> {
  return settings.undoEmailChange(services().api, token, clientAddress(await headers()), await getT());
}
