import { PROJECT_ROLE_LABELS } from '@fieldnotes/shared';
import type { ReactNode } from 'react';
import { ProjectNav, type NavItem } from '../../../../components/project-nav';
import { requireProject } from '../../../../lib/server';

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
  const { projectId } = await params;
  const { project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const lead = project.role === 'OWNER';
  const items: NavItem[] = [
    { href: base, label: 'Overview' },
    ...(lead ? [{ href: `${base}/forms`, label: 'Forms' }] : []),
    { href: `${base}/participants`, label: lead ? 'Participants' : 'My participants' },
    { href: `${base}/submissions`, label: lead ? 'Submissions' : 'My submissions' },
    ...(lead
      ? [
          { href: `${base}/themes`, label: 'AI themes' },
          { href: `${base}/team`, label: 'Team' },
          { href: `${base}/settings`, label: 'Settings' },
        ]
      : []),
  ];

  return (
    <div className="project-frame">
      <aside className="project-side">
        <p className="muted small-text">
          Project · <span data-testid="project-role">{PROJECT_ROLE_LABELS[project.role]}</span>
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
