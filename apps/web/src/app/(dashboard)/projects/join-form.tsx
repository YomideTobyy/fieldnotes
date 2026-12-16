'use client';

import { useActionState } from 'react';
import { joinProjectAction, type ProjectFormState } from './actions';
import { useT } from '../../../i18n/client';

/** Joining a project with the code its research lead shared (as a field worker). */
export function JoinProjectForm() {
  const t = useT();
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(joinProjectAction, null);
  return (
    <form action={action} className="card narrow">
      {state && !state.ok && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="code">{t('projects.joinCode')}</label>
      <input id="code" name="code" type="text" maxLength={64} required placeholder={t('projects.eGK7mpQ2xr')} autoComplete="off" />
      <button className="button secondary" type="submit" disabled={pending}>
        {pending ? t('projects.joining') : t('projects.join')}
      </button>
    </form>
  );
}
