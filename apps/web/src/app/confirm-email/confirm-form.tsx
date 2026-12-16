'use client';

import { tokenFromResetHash, type EmailChangeTokenStatus } from '@fieldnotes/shared';
import { useActionState, useEffect, useState } from 'react';
import { useT } from '../../i18n/client';
import { checkEmailLinkAction, confirmEmailAction, type ConfirmEmailState } from './actions';

type Check = { kind: 'checking' | 'no_token' | 'rate_limited' } | { kind: 'done'; status: EmailChangeTokenStatus; token: string };

/** Like the reset-password page: the token is read from after the "#" and taken out of the address bar. */
export function ConfirmEmailForm() {
  const t = useT();
  const [check, setCheck] = useState<Check>({ kind: 'checking' });

  useEffect(() => {
    const token = tokenFromResetHash(window.location.hash);
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setCheck({ kind: 'no_token' });
      return;
    }
    void checkEmailLinkAction(token).then((status) =>
      setCheck(status === 'rate_limited' ? { kind: 'rate_limited' } : { kind: 'done', status, token }),
    );
  }, []);

  if (check.kind === 'checking') return <p className="muted">{t('resetPassword.checkingLink')}</p>;
  if (check.kind === 'rate_limited') {
    return (
      <p className="notice error" role="alert">
        {t('resetPassword.tooManyAttemptsFromHere')}
      </p>
    );
  }
  if (check.kind !== 'done' || !check.status.valid) {
    return (
      <p className="notice error" role="alert" data-testid="email-link-invalid">
        {t('emailChange.linkInvalid')}
      </p>
    );
  }
  return <Confirm token={check.token} newEmail={check.status.newEmail} />;
}

function Confirm({ token, newEmail }: { token: string; newEmail: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<ConfirmEmailState, FormData>(confirmEmailAction.bind(null, token), null);
  const bold = { b: (text: string) => <strong>{text}</strong> };

  if (state?.ok) {
    return (
      <div className="notice info" role="status" data-testid="email-changed">
        <p>{t.rich('emailChange.done', { email: state.changed.email }, bold)}</p>
        {state.changed.platformOwner && <p>{t('emailChange.ownerNote')}</p>}
        <p>
          <a className="button" href="/">
            {t('emailChange.continue')}
          </a>
        </p>
      </div>
    );
  }
  return (
    <form action={action}>
      <p>{t.rich('emailChange.confirmIntro', { email: newEmail }, bold)}</p>
      {state && (
        <p className="notice error" role="alert">
          {state.issues[0]?.message ?? state.message}
        </p>
      )}
      <label htmlFor="password">{t('emailChange.password')}</label>
      <input id="password" name="currentPassword" type="password" autoComplete="current-password" maxLength={128} required autoFocus />
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('emailChange.confirming') : t('emailChange.confirm')}
      </button>
    </form>
  );
}
