import { PROJECT_ROLE_LABELS, type ProjectSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { load, requireUser } from '../../lib/server';
import { JoinProjectForm } from './projects/join-form';

/** Home: the projects this account belongs to, and how to start or join one. */
export default async function HomePage() {
  const { user, accessToken } = await requireUser();
  const projects = await load<ProjectSummary[]>('/projects', accessToken);

  return (
    <>
      <h1>{`Welcome, ${user.name}`}</h1>
      <p className="muted">{`Signed in as ${user.email}.`}</p>

      <div className="page-head">
        <h2>Your projects</h2>
        {user.canCreateProjects && (
          <Link className="button" href="/projects/new">
            Create a project
          </Link>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="muted" data-testid="no-projects">
          {user.canCreateProjects
            ? 'You are not in any project yet. Create one to start your own study, or join one with the code its research lead gave you.'
            : "You are not in any project yet. Join one with the code its research lead gave you. (Starting new projects is turned off on this server.)"}
        </p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Your role</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} data-testid="project-row">
                  <td>
                    <Link href={`/projects/${p.id}`}>{p.name}</Link>
                    {p.description && <div className="muted">{p.description}</div>}
                  </td>
                  <td>{PROJECT_ROLE_LABELS[p.role]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Join a project</h2>
      <JoinProjectForm />
    </>
  );
}
