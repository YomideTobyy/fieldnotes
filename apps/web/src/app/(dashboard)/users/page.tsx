import type { PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TestEmailButton } from '../../../components/email-status';
import { when } from '../../../lib/format';
import { load, requireAdmin, services } from '../../../lib/server';
import { testEmailAction } from './actions';

/** Every account on this server: for the platform owner only. */
export default async function UsersPage() {
  const { user: me, accessToken } = await requireAdmin();
  if (!me.isPlatformOwner) notFound();
  const [users, recovery] = await Promise.all([load<PublicUser[]>('/users', accessToken), services().api.recoveryOptions()]);
  const sorted = [...users].sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      Number(b.isPlatformOwner) - Number(a.isPlatformOwner) ||
      a.name.localeCompare(b.name),
  );

  return (
    <>
      <h1>Accounts</h1>
      <p className="muted">
        Every account on this server. What each one can see is decided per project, by its research leads. Here you can
        rename an account or deactivate it: a deactivated account can no longer sign in, and its sessions end at once.
        People make their own accounts (the dashboard's sign-up page, or the app), so only they ever know their
        password. You can't set or see anyone's password, and you see nothing of projects you are not in.
      </p>
      {recovery.email && <TestEmailButton email={me.email} run={testEmailAction} />}
      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Status</th>
              <th scope="col">Since (UTC)</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((u) => (
              <tr key={u.id} data-testid="user-row">
                <td>
                  <Link href={`/users/${u.id}`}>{u.name}</Link>
                  {u.id === me.id && <span className="muted"> (you)</span>}
                  {u.isPlatformOwner && <span className="badge"> platform owner</span>}
                </td>
                <td>{u.email}</td>
                <td>{u.isActive ? <span className="badge live">Active</span> : <span className="badge failed">Deactivated</span>}</td>
                <td>{when(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
