import { emailSchema, FORGOT_PASSWORD_ANSWER, NO_EMAIL_RECOVERY } from '@fieldnotes/shared';
import { createApiClient, normalizeServerUrl, OfflineError, type ApiClient } from '../api/client';

export type ForgotOutcome =
  /** A link was emailed (if the account exists: the server never says). */
  | { kind: 'sent'; message: string }
  /** This server has no email recovery: who can help instead. */
  | { kind: 'ask_lead'; message: string }
  | { kind: 'problem'; title: string; detail: string };

/**
 * "Forgot password?" from the phone (Phase 9). Asks the server whether it can
 * email a reset link; if so, asks for one. The link opens the dashboard's
 * reset page in the phone's browser.
 */
export async function forgotPassword(
  serverAddress: string,
  email: string,
  apiFor: (serverUrl: string) => ApiClient = createApiClient,
): Promise<ForgotOutcome> {
  const serverUrl = normalizeServerUrl(serverAddress);
  if (!serverUrl) return { kind: 'problem', title: 'Check the server address', detail: 'Type it as on the sign-in screen, e.g. 192.168.1.20:3000.' };
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return { kind: 'problem', title: 'Type your email', detail: 'The email address you sign in with.' };
  const api = apiFor(serverUrl);
  try {
    const options = await api.recoveryOptions();
    if (!options.email) return { kind: 'ask_lead', message: NO_EMAIL_RECOVERY };
    const result = await api.forgotPassword(parsed.data);
    if (result === 'off') return { kind: 'ask_lead', message: NO_EMAIL_RECOVERY };
    if (result === 'rate_limited') return { kind: 'problem', title: 'Too many requests', detail: 'Please wait a few minutes and try again.' };
    return { kind: 'sent', message: FORGOT_PASSWORD_ANSWER };
  } catch (error) {
    if (error instanceof OfflineError) {
      return { kind: 'problem', title: "Can't reach the server", detail: 'This needs a connection. Check the server address, then try again.' };
    }
    return { kind: 'problem', title: 'Something went wrong', detail: (error as Error).message };
  }
}
