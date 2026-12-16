import Link from 'next/link';
import { getT } from '../i18n/server';

const tabs = [
  { key: 'questions', label: 'nav.questions', href: (base: string, id: string) => `${base}/forms/${id}` },
  { key: 'submissions', label: 'nav.submissions', href: (base: string, id: string) => `${base}/submissions?formId=${id}` },
  { key: 'exports', label: 'nav.exports', href: (base: string, id: string) => `${base}/forms/${id}/exports` },
  { key: 'analyses', label: 'nav.aiThemes', href: (base: string, id: string) => `${base}/forms/${id}/analyses` },
] as const;

/** The sections of one form: its questions and its data. `base` is the project's path. */
export async function FormTabs({ base, formId, current }: { base: string; formId: string; current: (typeof tabs)[number]['key'] }) {
  const t = await getT();
  return (
    <nav className="tabs" aria-label={t('nav.formSections')}>
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href(base, formId)} aria-current={tab.key === current ? 'page' : undefined}>
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
