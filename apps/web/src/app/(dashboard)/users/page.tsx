import { formatJoinCode, type JoinCodeStatus, type PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { ActionButton } from '../../../components/action-button';
import { when } from '../../../lib/format';
import { load, requireAdmin } from '../../../lib/server';
import { replaceJoinCodeAction, turnOffJoinCodeAction } from './actions';

export default async function UsersPage() {
  const { user: me, accessToken } = await requireAdmin();
  const [users, joinCode] = await Promise.all([
    load<PublicUser[]>('/users', accessToken),
    load<JoinCodeStatus>('/join-code', accessToken),
  ]);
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
      <section className="card" aria-labelledby="join-code-heading">
        <h2 id="join-code-heading">Sign-up from the app</h2>
        {joinCode.code ? (
          <>
            <p>
              People with this code can create their own enumerator account in the mobile app ("Create an account"):
            </p>
            <p className="join-code" data-testid="join-code">
              {formatJoinCode(joinCode.code)}
            </p>
            <p className="muted">
              Share it with your field team only. A new code stops the old one from working; accounts already created
              keep working. {joinCode.createdAt && `Created ${when(joinCode.createdAt)} (UTC).`}
            </p>
            <ActionButton
              label="New code"
              busyLabel="Making a new code..."
              confirmText="Make a new code? The current one stops working at once."
              run={replaceJoinCodeAction}
            />{' '}
            <ActionButton
              label="Turn off sign-up"
              busyLabel="Turning off..."
              secondary
              confirmText="Turn off sign-up? Nobody can create an account in the app until you turn it on again."
              run={turnOffJoinCodeAction}
            />
          </>
        ) : (
          <>
            <p className="muted" data-testid="join-code-off">
              Sign-up is off: only you can create accounts ("New user"). Turn it on to get a join code your field team
              can use to create their own enumerator accounts in the mobile app.
            </p>
            <ActionButton label="Turn on sign-up" busyLabel="Turning on..." run={replaceJoinCodeAction} />
          </>
        )}
      </section>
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
