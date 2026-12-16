'use client';

import { useActionState } from 'react';
import { forgotPasswordAction, type ForgotState } from './actions';
import { useT } from '../../i18n/client';

export function ForgotForm() {
  const t = useT();
  const [state, action, pending] = useActionState<ForgotState, FormData>(forgotPasswordAction, null);
  if (state?.ok) {
    return (
      <p className="notice info" role="status" data-testid="forgot-sent">
        {state.message}
      </p>
    );
  }
  const issue = state && !state.ok ? state.issues.find((i) => i.path === 'email')?.message : undefined;
  return (
    <form action={action}>
      {state && !state.ok && !issue && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <label htmlFor="email">{t('forgotPassword.yourEmail')}</label>
      <input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      {issue && <p className="field-error">{issue}</p>}
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('forgotPassword.sending') : t('forgotPassword.sendMeLink')}
      </button>
    </form>
  );
}
