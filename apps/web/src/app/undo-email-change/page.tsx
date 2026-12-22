import { AuthBrand } from '../../components/brand-mark';
import type { Metadata } from 'next';
import { getT } from '../../i18n/server';
import { UndoEmailForm } from './undo-form';

// The link sent to the PREVIOUS address after an email change. Opening it
// changes nothing (mail programs open links by themselves): only the button does.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t('emailUndo.title')} · FieldNotes`, referrer: 'no-referrer' };
}

export default async function UndoEmailChangePage() {
  const t = await getT();
  return (
    <main className="login">
      <div className="card">
        <AuthBrand name={t('common.appName')} />
        <h1>{t('emailUndo.title')}</h1>
        <UndoEmailForm />
      </div>
    </main>
  );
}
