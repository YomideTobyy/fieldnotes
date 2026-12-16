import { emailSchema, FORGOT_PASSWORD_ANSWER, NO_EMAIL_RECOVERY } from '@fieldnotes/shared';
import { createApiClient, normalizeServerUrl, OfflineError, type ApiClient } from '../api/client';
import { t } from '../i18n';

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
  if (!serverUrl) return { kind: 'problem', title: t('forgotPassword.checkServerAddress'), detail: t('forgotPassword.typeAsSignScreenE') };
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return { kind: 'problem', title: t('forgotPassword.typeYourEmail'), detail: t('forgotPassword.emailAddressYouSign') };
  const api = apiFor(serverUrl);
  try {
    const options = await api.recoveryOptions();
    if (!options.email) return { kind: 'ask_lead', message: NO_EMAIL_RECOVERY };
    const result = await api.forgotPassword(parsed.data);
    if (result === 'off') return { kind: 'ask_lead', message: NO_EMAIL_RECOVERY };
    if (result === 'rate_limited') return { kind: 'problem', title: t('forgotPassword.tooManyRequests'), detail: t('forgotPassword.pleaseWaitFewMinutesTry') };
    return { kind: 'sent', message: FORGOT_PASSWORD_ANSWER };
  } catch (error) {
    if (error instanceof OfflineError) {
      return { kind: 'problem', title: t('forgotPassword.canTReachServer'), detail: t('forgotPassword.thisNeedsConnectionCheckServer') };
    }
    return { kind: 'problem', title: t('forgotPassword.somethingWentWrong'), detail: (error as Error).message };
  }
}
