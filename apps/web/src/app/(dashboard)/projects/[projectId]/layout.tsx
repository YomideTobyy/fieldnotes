import { PROJECT_ROLE_LABELS } from '@fieldnotes/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireProject } from '../../../../lib/server';

// The frame of one project's pages: its name, the visitor's role in it, and
// its sections. (Each page checks access itself as well.)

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

  return (
    <>
      <div className="project-head">
        <p className="muted">
          Project · <span data-testid="project-role">{PROJECT_ROLE_LABELS[project.role]}</span>
        </p>
        <h1 className="project-name" data-testid="project-name">
          {project.name}
        </h1>
        <nav className="tabs" aria-label="Project sections">
          {lead && <Link href={`${base}/forms`}>Forms</Link>}
          <Link href={`${base}/submissions`}>{lead ? 'Submissions' : 'My submissions'}</Link>
          <Link href={`${base}/participants`}>{lead ? 'Participants' : 'My participants'}</Link>
          {lead && <Link href={`${base}/themes`}>AI themes</Link>}
          {lead && <Link href={`${base}/team`}>Team</Link>}
          {lead && <Link href={`${base}/settings`}>Settings</Link>}
        </nav>
      </div>
      {children}
    </>
  );
}
