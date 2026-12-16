'use client';

import type { EmailChangeTokenStatus } from '@fieldnotes/shared';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { EmailLock } from '../../components/email-lock';
import { useT } from '../../i18n/client';
import { takeLinkToken } from '../../lib/link-token';
import { checkEmailLinkAction, confirmEmailAction, lockConfirmedEmailAction, type ConfirmEmailState } from './actions';

type Check = { kind: 'checking' | 'no_token' | 'rate_limited' } | { kind: 'done'; status: EmailChangeTokenStatus; token: string };

/** Like the reset-password page: the token is read from after the "#" and taken out of the address bar. */
export function ConfirmEmailForm() {
  const t = useT();
  const [check, setCheck] = useState<Check>({ kind: 'checking' });

  useEffect(() => {
    void takeLinkToken().then(async (token) => {
      if (!token) return setCheck({ kind: 'no_token' });
      const status = await checkEmailLinkAction(token);
      setCheck(status === 'rate_limited' ? { kind: 'rate_limited' } : { kind: 'done', status, token });
    });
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

/** The previous address can undo the change for a few days; this switches that off, from 24 hours after that address was sent the link. */
function LockNow({ lockToken, until, lockFrom }: { lockToken: string; until: string; lockFrom: string }) {
  const t = useT();
  const [outcome, setOutcome] = useState<'locked' | 'too_early' | 'failed' | null>(null);
  const [pending, startTransition] = useTransition();
  if (outcome === 'locked') return <p data-testid="email-locked">{t('emailChange.locked')}</p>;
  return (
    <div data-testid="email-lock">
      {/* It has only just changed: the button comes later, if the page is still open then. */}
      <EmailLock undoUntil={until} lockFrom={lockFrom} open={false} earliest>
        {(outcome === 'failed' || outcome === 'too_early') && (
          <p className="notice error" role="alert">
            {/* Too early: the email was delayed, or this device's clock is ahead. */}
            {outcome === 'too_early' ? t('emailChange.lockTooEarly') : t('emailChange.lockOnAccountPage')}
          </p>
        )}
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={() => startTransition(async () => setOutcome(await lockConfirmedEmailAction(lockToken)))}
        >
          {pending ? t('emailChange.locking') : t('emailChange.lock')}
        </button>
      </EmailLock>
    </div>
  );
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
        <LockNow lockToken={state.changed.lockToken} until={state.changed.undoUntil} lockFrom={state.changed.lockFrom} />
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
