import { type ProjectSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { load, requireUser } from '../../lib/server';
import { JoinProjectForm } from './projects/join-form';
import { getT } from '../../i18n/server';
import { ROLE } from '../../i18n/labels';

/** Home: the projects this account belongs to, and how to start or join one. */
export default async function HomePage() {
  const t = await getT();
  const { user, accessToken } = await requireUser();
  const projects = await load<ProjectSummary[]>('/projects', accessToken);

  return (
    <>
      <h1>{t('home.welcomeName', { name: user.name })}</h1>
      <p className="muted">{t('home.signedAsEmail', { email: user.email })}</p>

      <div className="page-head">
        <h2>{t('home.yourProjects')}</h2>
        {user.canCreateProjects && (
          <Link className="button" href="/projects/new">
            {t('home.createProject')}
          </Link>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="muted" data-testid="no-projects">
          {user.canCreateProjects
            ? t('home.youNotAnyProjectYet')
            : t('home.youNotAnyProjectYet2')}
        </p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('home.project')}</th>
                <th scope="col">{t('home.yourRole')}</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} data-testid="project-row">
                  <td>
                    <Link href={`/projects/${p.id}`}>{p.name}</Link>
                    {p.description && <div className="muted">{p.description}</div>}
                  </td>
                  <td>{t(ROLE[p.role])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>{t('home.joinProject')}</h2>
      <JoinProjectForm />
    </>
  );
}
