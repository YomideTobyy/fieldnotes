'use client';

import { tokenFromResetHash, type UndoEmailTokenStatus } from '@fieldnotes/shared';
import { useEffect, useState, useTransition } from 'react';
import { useT } from '../../i18n/client';
import { checkUndoLinkAction, undoEmailChangeAction, type UndoEmailState } from './actions';

type Check = { kind: 'checking' | 'no_token' | 'rate_limited' } | { kind: 'done'; status: UndoEmailTokenStatus; token: string };

/** Like the reset-password page: the token is read from after the "#" and taken out of the address bar. */
export function UndoEmailForm() {
  const t = useT();
  const [check, setCheck] = useState<Check>({ kind: 'checking' });

  useEffect(() => {
    const token = tokenFromResetHash(window.location.hash);
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setCheck({ kind: 'no_token' });
      return;
    }
    void checkUndoLinkAction(token).then((status) =>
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
      <p className="notice error" role="alert" data-testid="undo-link-invalid">
        {t('emailUndo.linkInvalid')}
      </p>
    );
  }
  return <Undo token={check.token} email={check.status.email} />;
}

function Undo({ token, email }: { token: string; email: string }) {
  const t = useT();
  const [state, setState] = useState<UndoEmailState>(null);
  const [pending, startTransition] = useTransition();
  const bold = { b: (text: string) => <strong>{text}</strong> };

  if (state?.ok) {
    return (
      <div className="notice info" role="status" data-testid="email-undone">
        <p>{t.rich('emailUndo.done', { email: state.undone.email }, bold)}</p>
        <p>{t(state.undone.resetEmailSent ? 'emailUndo.resetSent' : 'emailUndo.resetNotSent')}</p>
        {state.undone.platformOwner && <p>{t('emailUndo.ownerNote')}</p>}
        <p>
          <a className={state.undone.resetEmailSent ? 'button secondary' : 'button'} href="/forgot-password">
            {t('emailUndo.forgotPassword')}
          </a>
        </p>
      </div>
    );
  }
  return (
    <>
      <p>{t.rich('emailUndo.onlyIfNotYou', {}, bold)}</p>
      <p>{t.rich('emailUndo.whatHappens', { email }, bold)}</p>
      {state && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      <button
        type="button"
        className="button"
        disabled={pending}
        onClick={() => startTransition(async () => setState(await undoEmailChangeAction(token)))}
      >
        {pending ? t('emailUndo.undoing') : t('emailUndo.undo')}
      </button>
    </>
  );
}
