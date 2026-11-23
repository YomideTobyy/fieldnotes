import type { PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { when } from '../../../lib/format';
import { load, requireAdmin } from '../../../lib/server';

export default async function UsersPage() {
  const { user: me, accessToken } = await requireAdmin();
  const users = await load<PublicUser[]>('/users', accessToken);
  const sorted = [...users].sort(
    (a, b) => Number(b.isActive) - Number(a.isActive) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name),
  );

  return (
    <>
      <div className="page-head">
        <h1>Users</h1>
        <Link className="button" href="/users/new">
          New user
        </Link>
      </div>
      <p className="muted">
        Admins use this dashboard; enumerators collect interviews with the mobile app. A deactivated user can no longer
        sign in, and their sessions end at once.
      </p>
      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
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
                </td>
                <td>{u.email}</td>
                <td>{u.role === 'ADMIN' ? 'Admin' : 'Enumerator'}</td>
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
