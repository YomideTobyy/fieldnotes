'use client';

import { useActionState } from 'react';
import { joinProjectAction, type ProjectFormState } from './actions';

/** Joining a project with the code its research lead shared (as a field worker). */
export function JoinProjectForm() {
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(joinProjectAction, null);
  return (
    <form action={action} className="card narrow">
      {state && !state.ok && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="code">Join code</label>
      <input id="code" name="code" type="text" maxLength={64} required placeholder="e.g. K7MP-Q2XR" autoComplete="off" />
      <button className="button secondary" type="submit" disabled={pending}>
        {pending ? 'Joining...' : 'Join'}
      </button>
    </form>
  );
}
