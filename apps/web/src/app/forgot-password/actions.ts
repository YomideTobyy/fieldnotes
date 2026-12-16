'use server';

import { headers } from 'next/headers';
import { clientAddress } from '../../lib/client-address';
import { requestResetEmail } from '../../lib/reset-commands';
import { services } from '../../lib/server';
import { getT } from '../../i18n/server';

export type ForgotState = { ok: true; message: string } | { ok: false; message: string; issues: { path: string; message: string }[] } | null;

/** "Forgot password?" (no sign-in). The visitor's address is passed on for the API's limits. */
export async function forgotPasswordAction(_previous: ForgotState, formData: FormData): Promise<ForgotState> {
  const t = await getT();
  const result = await requestResetEmail(services().api, formData.get('email'), clientAddress(await headers()), t);
  if (result.ok) return { ok: true, message: result.message };
  return 'message' in result ? result : { ok: false, message: t('forgotPassword.pleaseTryAgain'), issues: [] };
}
