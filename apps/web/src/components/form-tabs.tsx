import Link from 'next/link';

const tabs = [
  { key: 'questions', label: 'Questions', href: (id: string) => `/forms/${id}` },
  { key: 'submissions', label: 'Submissions', href: (id: string) => `/submissions?formId=${id}` },
  { key: 'exports', label: 'Exports', href: (id: string) => `/forms/${id}/exports` },
  { key: 'analyses', label: 'AI themes', href: (id: string) => `/forms/${id}/analyses` },
] as const;

/** The sections of one form: its questions and its data. */
export function FormTabs({ formId, current }: { formId: string; current: (typeof tabs)[number]['key'] }) {
  return (
    <nav className="tabs" aria-label="Form sections">
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href(formId)} aria-current={tab.key === current ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
