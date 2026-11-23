import type { PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../components/action-button';
import { when } from '../../../../lib/format';
import { load, requireAdmin } from '../../../../lib/server';
import { setActiveAction } from '../actions';
import { EditUserForm, ResetPasswordForm } from './user-forms';

export default async function UserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { created } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user: me, accessToken } = await requireAdmin();
  // The API lists users; there is no single-user route, so find it in the list.
  const users = await load<PublicUser[]>('/users', accessToken);
  const user = users.find((u) => u.id === id.toLowerCase());
  if (!user) notFound();
  const isMe = user.id === me.id;

  return (
    <>
      <p>
        <Link href="/users">&larr; Users</Link>
      </p>
      <h1>{user.name}</h1>
      {created === '1' && (
        <p className="notice info" role="status">
          User created. Give them their email address and first password.
        </p>
      )}
      <dl className="facts card">
        <dt>Email</dt>
        <dd>{user.email}</dd>
        <dt>Role</dt>
        <dd>{user.role === 'ADMIN' ? 'Admin' : 'Enumerator'}</dd>
        <dt>Status</dt>
        <dd>{user.isActive ? <span className="badge live">Active</span> : <span className="badge failed">Deactivated</span>}</dd>
        <dt>Since (UTC)</dt>
        <dd>{when(user.createdAt)}</dd>
      </dl>

      <h2>Name and role</h2>
      <EditUserForm userId={user.id} name={user.name} role={user.role} isMe={isMe} />

      <h2>Password</h2>
      <ResetPasswordForm userId={user.id} />

      <h2>Access</h2>
      {isMe ? (
        <p className="muted">You can't deactivate your own account. Another admin can.</p>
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
