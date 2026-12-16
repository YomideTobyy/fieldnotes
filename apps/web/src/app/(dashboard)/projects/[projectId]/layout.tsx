import type { ReactNode } from 'react';
import { ProjectNav, type NavItem } from '../../../../components/project-nav';
import { requireProject } from '../../../../lib/server';
import { getT } from '../../../../i18n/server';
import { ROLE } from '../../../../i18n/labels';

// The frame of one project's pages: its name, the visitor's role in it, and
// a menu of its sections (down the side, or behind "☰ Menu" on a phone).
// (Each page checks access itself as well.)

export default async function ProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const t = await getT();
  const { projectId } = await params;
  const { project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const lead = project.role === 'OWNER';
  const items: NavItem[] = [
    { href: base, label: t('home.overview') },
    ...(lead ? [{ href: `${base}/forms`, label: t('home.forms') }] : []),
    { href: `${base}/participants`, label: lead ? t('home.participants') : t('home.myParticipants') },
    { href: `${base}/submissions`, label: lead ? t('home.submissions') : t('home.mySubmissions') },
    ...(lead
      ? [
          { href: `${base}/themes`, label: t('home.aiThemes') },
          { href: `${base}/team`, label: t('home.team') },
          { href: `${base}/settings`, label: t('home.settings') },
        ]
      : [{ href: `${base}/ai`, label: t('home.aiUse') }]),
  ];

  return (
    <div className="project-frame">
      <aside className="project-side">
        <p className="muted small-text">
          {t.rich('home.projectProjectrolelabels', { projectRoleLabels: t(ROLE[project.role]) }, { span: (text) => <span data-testid="project-role">{text}</span> })}
        </p>
        <p className="project-name" data-testid="project-name">
          {project.name}
        </p>
        <ProjectNav items={items} />
      </aside>
      <div className="project-main">{children}</div>
    </div>
  );
}
