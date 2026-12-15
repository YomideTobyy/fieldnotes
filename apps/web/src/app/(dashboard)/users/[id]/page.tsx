import type { PasswordResetAuditEntry, PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../components/action-button';
import { PasswordResetRecord } from '../../../../components/password-reset-record';
import { when } from '../../../../lib/format';
import { load, requireAdmin, services } from '../../../../lib/server';
import { sendResetEmailAction, setActiveAction } from '../actions';
import { EditUserForm } from './user-forms';

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user: me, accessToken } = await requireAdmin();
  // The API lists users; there is no single-user route, so find it in the list.
  const users = await load<PublicUser[]>('/users', accessToken);
  const user = users.find((u) => u.id === id.toLowerCase());
  if (!user) notFound();
  const isMe = user.id === me.id;
  const [record, recovery] = await Promise.all([
    load<PasswordResetAuditEntry[]>(`/users/${user.id}/password-resets`, accessToken),
    services().api.recoveryOptions(),
  ]);

  return (
    <>
      <p>
        <Link href="/users">&larr; Users</Link>
      </p>
      <h1>{user.name}</h1>
      <dl className="facts card">
        <dt>Email</dt>
        <dd>{user.email}</dd>
        <dt>Runs this server</dt>
        <dd>{user.isPlatformOwner ? 'Yes (platform owner)' : 'No'}</dd>
        <dt>Status</dt>
        <dd>{user.isActive ? <span className="badge live">Active</span> : <span className="badge failed">Deactivated</span>}</dd>
        <dt>Since (UTC)</dt>
        <dd>{when(user.createdAt)}</dd>
      </dl>

      <h2>Name</h2>
      <EditUserForm userId={user.id} name={user.name} />

      <h2>Password</h2>
      {isMe ? (
        <p className="muted">To change your own password, use your <Link href="/account">Account page</Link>.</p>
      ) : (
        <>
          <p className="muted">
            You can't see, set or reset anyone's password, and you never get a reset link. If they have forgotten it,
            you can have the normal reset email sent to their own address ({user.email}): the link in it goes only to
            them, works once, for 1 hour. It is recorded that you asked, and they see that on their Account page.
          </p>
          {!recovery.email ? (
            <p className="muted" data-testid="reset-email-off">
              Password recovery by email is off on this server, so no reset email can be sent. A research lead can make a
              field worker a reset link (Team page).
            </p>
          ) : user.isActive ? (
            <ActionButton
              label="Send reset email"
              busyLabel="Sending..."
              secondary
              confirmText={`Send a password reset email to ${user.name} (${user.email})? It is recorded that you asked, and they will see that.`}
              run={sendResetEmailAction.bind(null, user.id)}
            />
          ) : (
            <p className="muted">Reactivate the account first.</p>
          )}
        </>
      )}
      <h3>Password reset record</h3>
      <PasswordResetRecord entries={record} empty="No password resets for this account." />

      <h2>Access</h2>
      {isMe ? (
        <p className="muted">You can't deactivate your own account. Another platform owner can.</p>
      ) : user.isActive ? (
        <>
          <p className="muted">Deactivating stops this user signing in and ends all their sessions at once. Their data stays.</p>
          <ActionButton
            label="Deactivate"
            busyLabel="Deactivating..."
            secondary
            confirmText={`Deactivate ${user.name}? They are signed out everywhere at once.`}
            run={setActiveAction.bind(null, user.id, false)}
          />
        </>
      ) : (
        <>
          <p className="muted">Reactivating lets this user sign in again (old sessions stay ended).</p>
          <ActionButton label="Reactivate" busyLabel="Reactivating..." run={setActiveAction.bind(null, user.id, true)} />
        </>
      )}
    </>
  );
}
