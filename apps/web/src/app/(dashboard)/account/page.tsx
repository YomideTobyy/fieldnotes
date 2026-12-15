import { PROJECT_ROLE_LABELS, type PasswordResetAuditEntry, type ProjectSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { PasswordResetRecord } from '../../../components/password-reset-record';
import { load, requireUser } from '../../../lib/server';
import { LeaveProjectButton, NameForm, PasswordForm, SignOutOthersForm } from './account-forms';

// Your own account (Phase 9): for everyone who is signed in. Everything here
// changes only your own account; the API takes "who" from your sign-in.

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, accessToken } = await requireUser();
  const [projects, resets] = await Promise.all([
    load<ProjectSummary[]>('/projects', accessToken),
    load<PasswordResetAuditEntry[]>('/me/password-resets', accessToken),
  ]);
  const left = (await searchParams).left === '1';

  return (
    <>
      <h1>Your account</h1>
      <p className="muted">
        Signed in as <strong>{user.email}</strong>
        {user.isPlatformOwner ? ' · platform owner (you manage accounts on this server)' : ''}
      </p>
      {left && (
        <p className="notice info" role="status">
          You left the project.
        </p>
      )}

      <NameForm name={user.name} />
      <PasswordForm />
      <SignOutOthersForm />

      <section className="card" aria-labelledby="projects-heading">
        <h3 id="projects-heading">Your projects</h3>
        {projects.length === 0 ? (
          <p className="muted">You are not in any project.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Your role</th>
                <th scope="col">
                  <span className="sr-only">Leave</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => (
                <tr key={project.id} data-testid="account-project">
                  <td>
                    <Link href={`/projects/${project.id}`}>{project.name}</Link>
                  </td>
                  <td>{PROJECT_ROLE_LABELS[project.role]}</td>
                  <td>
                    <LeaveProjectButton projectId={project.id} projectName={project.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">
          A project always keeps at least one research lead: if you are its only one, make someone else research lead
          on its Team page before you leave.
        </p>
      </section>
      <section className="card" aria-labelledby="resets-heading">
        <h3 id="resets-heading">Password resets of your account</h3>
        <p className="muted">Every reset of your password by someone else is listed here, with who did it. It can't be removed.</p>
        <PasswordResetRecord entries={resets} empty="Nobody has reset your password." />
      </section>
    </>
  );
}
