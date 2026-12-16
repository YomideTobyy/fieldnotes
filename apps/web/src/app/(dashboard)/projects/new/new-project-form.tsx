'use client';

import { useActionState } from 'react';
import { createProjectAction, type ProjectFormState } from '../actions';
import { useT } from '../../../../i18n/client';

export function NewProjectForm() {
  const t = useT();
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(createProjectAction, null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);
  return (
    <form action={action} className="card narrow">
      {state && !state.ok && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="name">{t('projects.projectName')}</label>
      <input id="name" name="name" type="text" maxLength={120} required aria-invalid={Boolean(issue('name'))} />
      {issue('name') && <p className="field-error">{issue('name')}</p>}
      <label htmlFor="description">{t('projects.descriptionOptional')}</label>
      <textarea id="description" name="description" maxLength={2000} rows={3} />
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('projects.creating') : t('projects.createProject')}
      </button>
    </form>
  );
}
