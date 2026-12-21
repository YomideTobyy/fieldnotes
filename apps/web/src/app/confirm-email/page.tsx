import { AuthBrand } from '../../components/brand-mark';
import type { Metadata } from 'next';
import { getT } from '../../i18n/server';
import { ConfirmEmailForm } from './confirm-form';

// The link from "Change your email address" (Phase 10). It can be opened on
// any device, signed in or not: the link and the account's password are asked.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t('emailChange.confirmTitle')} · FieldNotes`, referrer: 'no-referrer' };
}

export default async function ConfirmEmailPage() {
  const t = await getT();
  return (
    <main className="login">
      <div className="card">
        <AuthBrand name={t('common.appName')} />
        <h1>{t('emailChange.confirmTitle')}</h1>
        <ConfirmEmailForm />
      </div>
    </main>
  );
}
