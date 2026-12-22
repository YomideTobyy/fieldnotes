import type { ProjectSummary } from '@fieldnotes/shared';
import type { ReactNode } from 'react';
import { BrandMark } from '../../components/brand-mark';
import { ProjectSwitcher } from '../../components/project-switcher';
import { load, requireUser } from '../../lib/server';
import { getT } from '../../i18n/server';

// The frame around every dashboard page: brand, the project switcher, who is
// signed in. (Each page checks the session and its project itself as well.)

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const t = await getT();
  const { user, accessToken } = await requireUser();
  const projects = await load<ProjectSummary[]>('/projects', accessToken);
  return (
    <>
      <header className="topbar">
        <span className="brand">
          <BrandMark size={28} />
          {t('home.fieldnotes')}
        </span>
        <nav aria-label={t('home.sections')}>
          <a href="/">{t('home.projects')}</a>
          {user.isPlatformOwner && <a href="/users">{t('home.accounts')}</a>}
        </nav>
        <ProjectSwitcher projects={projects} />
        <a href="/account" className="muted" title={t('home.yourAccountNamePasswordDevices')}>
          {user.name}
        </a>
        <form method="post" action="/auth/logout">
          <button className="button secondary" type="submit">
            {t('home.signOut')}
          </button>
        </form>
      </header>
      <main className="content">{children}</main>
    </>
  );
}
