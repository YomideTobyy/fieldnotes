'use client';

import { useActionState } from 'react';
import { createProjectAction, type ProjectFormState } from '../actions';

export function NewProjectForm() {
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(createProjectAction, null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);
  return (
    <form action={action} className="card narrow">
      {state && !state.ok && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="name">Project name</label>
      <input id="name" name="name" type="text" maxLength={120} required aria-invalid={Boolean(issue('name'))} />
      {issue('name') && <p className="field-error">{issue('name')}</p>}
      <label htmlFor="description">Description (optional)</label>
      <textarea id="description" name="description" maxLength={2000} rows={3} />
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Creating...' : 'Create project'}
      </button>
    </form>
  );
}
