'use client';

import { useActionState } from 'react';
import { PasswordField } from '../../../../components/password-field';
import { createUserAction, type UserFormState } from '../actions';

export function NewUserForm() {
  const [state, action, pending] = useActionState<UserFormState, FormData>(createUserAction, null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);

  return (
    <form action={action} className="card narrow">
      {state && !state.ok && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="name">Name</label>
      <input id="name" name="name" type="text" maxLength={100} required aria-invalid={Boolean(issue('name'))} />
      {issue('name') && <p className="field-error">{issue('name')}</p>}

      <label htmlFor="email">Email (used to sign in)</label>
      <input id="email" name="email" type="email" maxLength={254} required aria-invalid={Boolean(issue('email'))} />
      {issue('email') && <p className="field-error">{issue('email')}</p>}

      <label htmlFor="role">Role</label>
      <select id="role" name="role" defaultValue="ENUMERATOR">
        <option value="ENUMERATOR">Enumerator: collects interviews with the mobile app</option>
        <option value="ADMIN">Admin: uses this dashboard, manages forms, data and users</option>
      </select>

      <PasswordField id="password" label="First password" error={issue('password')} />

      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Creating...' : 'Create user'}
      </button>
    </form>
  );
}
