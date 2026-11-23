'use client';

import type { Role } from '@fieldnotes/shared';
import { useActionState } from 'react';
import { PasswordField } from '../../../../components/password-field';
import { resetPasswordAction, updateUserAction, type UserFormState } from '../actions';

function Outcome({ state }: { state: UserFormState }) {
  if (!state) return null;
  return (
    <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'}>
      {state.message}
    </p>
  );
}

const issueOf = (state: UserFormState, path: string) =>
  state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined;

export function EditUserForm({ userId, name, role, isMe }: { userId: string; name: string; role: Role; isMe: boolean }) {
  const [state, action, pending] = useActionState<UserFormState, FormData>(updateUserAction.bind(null, userId), null);
  return (
    <form action={action} className="card narrow">
      <Outcome state={state} />
      <label htmlFor="name">Name</label>
      <input id="name" name="name" type="text" maxLength={100} required defaultValue={name} />
      {issueOf(state, 'name') && <p className="field-error">{issueOf(state, 'name')}</p>}
      <label htmlFor="role">Role</label>
      {isMe ? (
        // Not sent at all: you can't remove your own ADMIN role.
        <p className="hint">Admin. You can't remove your own ADMIN role; another admin can.</p>
      ) : (
        <select id="role" name="role" defaultValue={role}>
          <option value="ENUMERATOR">Enumerator</option>
          <option value="ADMIN">Admin</option>
        </select>
      )}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Saving...' : 'Save'}
      </button>
    </form>
  );
}

export function ResetPasswordForm({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<UserFormState, FormData>(resetPasswordAction.bind(null, userId), null);
  return (
    <form action={action} className="card narrow">
      <Outcome state={state} />
      <PasswordField id="new-password" label="New password" error={issueOf(state, 'password')} />
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Changing...' : 'Set new password'}
      </button>
    </form>
  );
}
