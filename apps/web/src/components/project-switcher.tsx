'use client';

import { type ProjectSummary } from '@fieldnotes/shared';
import { usePathname, useRouter } from 'next/navigation';
import { useT } from '../i18n/client';
import { ROLE } from '../i18n/labels';

/**
 * Switches between the projects this account belongs to. It keeps you in the
 * same section where it can (forms stay forms), else opens the project's front
 * page. Only navigation: each page checks access with the API itself.
 */
export function ProjectSwitcher({ projects }: { projects: ProjectSummary[] }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const match = /^\/projects\/([0-9a-f-]{36})(?:\/([a-z-]+))?/.exec(pathname);
  const current = match?.[1] ?? '';
  const section = match?.[2];
  if (projects.length === 0) return null;

  return (
    <label className="switcher">
      <span className="sr-only">{t('nav.project')}</span>
      <select
        aria-label={t('nav.project')}
        value={current}
        onChange={(event) => {
          const id = event.target.value;
          if (!id) return router.push('/');
          const target = projects.find((p) => p.id === id);
          // A field worker has no forms/team/settings: their front page decides.
          const keep = section && (target?.role === 'OWNER' || section === 'submissions') ? `/${section}` : '';
          router.push(`/projects/${id}${keep}`);
        }}
      >
        <option value="">{t('nav.allProjects')}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {`${p.name} (${t(ROLE[p.role])})`}
          </option>
        ))}
      </select>
    </label>
  );
}
