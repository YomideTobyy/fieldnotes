import { AuthBrand } from '../../components/brand-mark';
import type { Metadata } from 'next';
import { ResetForm } from './reset-form';
import { getT } from '../../i18n/server';

// Choosing a new password with a one-time link (Phase 9). No sign-in: the
// link is the credential. It works once; using it signs the person out
// everywhere.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t('resetPassword.chooseNewPassword')} · FieldNotes`, referrer: 'no-referrer' };
}

export default async function ResetPasswordPage() {
  const t = await getT();
  return (
    <main className="login">
      <div className="card">
        <AuthBrand name={t('common.appName')} />
        <h1>{t('resetPassword.chooseNewPassword')}</h1>
        <ResetForm />
        <p className="muted">
          <a href="/login">{t('resetPassword.backSign')}</a>
        </p>
      </div>
    </main>
  );
}
