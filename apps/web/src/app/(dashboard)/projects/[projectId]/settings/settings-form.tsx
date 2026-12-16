'use client';

import { useActionState } from 'react';
import { updateProjectAction, type ProjectFormState } from '../../actions';
import { useT } from '../../../../../i18n/client';

export function ProjectSettingsForm({ projectId, name, description }: { projectId: string; name: string; description: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<ProjectFormState, FormData>(updateProjectAction.bind(null, projectId), null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);
  return (
    <form action={action} className="card narrow">
      {state && (
        <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'}>
          {state.message}
        </p>
      )}
      <label htmlFor="name">{t('settings.projectName')}</label>
      <input id="name" name="name" type="text" maxLength={120} required defaultValue={name} aria-invalid={Boolean(issue('name'))} />
      {issue('name') && <p className="field-error">{issue('name')}</p>}
      <label htmlFor="description">{t('settings.descriptionOptional')}</label>
      <textarea id="description" name="description" maxLength={2000} rows={3} defaultValue={description} />
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('settings.saving') : t('settings.save')}
      </button>
    </form>
  );
}
