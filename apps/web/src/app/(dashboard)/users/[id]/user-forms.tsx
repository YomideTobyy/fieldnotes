'use client';

import { useActionState } from 'react';
import { updateUserAction, type UserFormState } from '../actions';
import { useT } from '../../../../i18n/client';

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

export function EditUserForm({ userId, name }: { userId: string; name: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<UserFormState, FormData>(updateUserAction.bind(null, userId), null);
  return (
    <form action={action} className="card narrow">
      <Outcome state={state} />
      <label htmlFor="name">{t('accounts.name')}</label>
      <input id="name" name="name" type="text" maxLength={100} required defaultValue={name} />
      {issueOf(state, 'name') && <p className="field-error">{issueOf(state, 'name')}</p>}
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('accounts.saving') : t('accounts.save')}
      </button>
    </form>
  );
}
