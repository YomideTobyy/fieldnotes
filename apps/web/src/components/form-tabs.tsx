import Link from 'next/link';

const tabs = [
  { key: 'questions', label: 'Questions', href: (base: string, id: string) => `${base}/forms/${id}` },
  { key: 'submissions', label: 'Submissions', href: (base: string, id: string) => `${base}/submissions?formId=${id}` },
  { key: 'exports', label: 'Exports', href: (base: string, id: string) => `${base}/forms/${id}/exports` },
  { key: 'analyses', label: 'AI themes', href: (base: string, id: string) => `${base}/forms/${id}/analyses` },
] as const;

/** The sections of one form: its questions and its data. `base` is the project's path. */
export function FormTabs({ base, formId, current }: { base: string; formId: string; current: (typeof tabs)[number]['key'] }) {
  return (
    <nav className="tabs" aria-label="Form sections">
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href(base, formId)} aria-current={tab.key === current ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
