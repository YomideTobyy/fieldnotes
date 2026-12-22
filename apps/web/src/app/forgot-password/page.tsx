import { AuthBrand } from '../../components/brand-mark';
import { services } from '../../lib/server';
import { ForgotForm } from './forgot-form';
import { getT } from '../../i18n/server';

// "Forgot password?" (Phase 9). With email set up on this server: a one-hour
// link by email. Without: who can help instead.

export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  const t = await getT();
  const options = await services().api.recoveryOptions();
  return (
    <main className="login">
      <div className="card">
        <AuthBrand name={t('common.appName')} />
        <h1>{t('forgotPassword.forgotYourPassword')}</h1>
        {options.email ? (
          <>
            <p className="muted">{t('forgotPassword.weEmailYouLinkChoose')}</p>
            <ForgotForm />
          </>
        ) : (
          <p className="notice info" data-testid="no-email-recovery">
            {t('forgotPassword.askYourLead')}
          </p>
        )}
        <p className="muted">
          <a href="/login">{t('forgotPassword.backSign')}</a>
        </p>
      </div>
    </main>
  );
}
