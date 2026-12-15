import type { ProjectSummary } from '@fieldnotes/shared';
import type { ReactNode } from 'react';
import { ProjectSwitcher } from '../../components/project-switcher';
import { load, requireUser } from '../../lib/server';

// The frame around every dashboard page: brand, the project switcher, who is
// signed in. (Each page checks the session and its project itself as well.)

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, accessToken } = await requireUser();
  const projects = await load<ProjectSummary[]>('/projects', accessToken);
  return (
    <>
      <header className="topbar">
        <span className="brand">FieldNotes</span>
        <nav aria-label="Sections">
          <a href="/">Projects</a>
          {user.isPlatformOwner && <a href="/users">Accounts</a>}
        </nav>
        <ProjectSwitcher projects={projects} />
        <a href="/account" className="muted" title="Your account: name, password, devices, projects">
          {user.name}
        </a>
        <form method="post" action="/auth/logout">
          <button className="button secondary" type="submit">
            Sign out
          </button>
        </form>
      </header>
      <main className="content">{children}</main>
    </>
  );
}
