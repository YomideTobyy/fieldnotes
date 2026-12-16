'use client';

import type { EmailChangeStatus } from '@fieldnotes/shared';
import { useActionState } from 'react';
import { ActionButton } from '../../../components/action-button';
import { EmailLock } from '../../../components/email-lock';
import { useT } from '../../../i18n/client';
import { cancelEmailChangeAction, lockEmailChangeAction, requestEmailChangeAction, type AccountFormState } from './actions';

/** After a change: the previous address can undo it for a few days, unless it is locked here (from 24 hours after that address was sent the link). */
export function LockEmailChange({ until, lockFrom, open }: { until: string; lockFrom: string | null; open: boolean }) {
  const t = useT();
  return (
    <section className="card narrow" aria-labelledby="email-lock-heading" data-testid="email-lock">
      <h3 id="email-lock-heading">{t('emailChange.title')}</h3>
      <EmailLock undoUntil={until} lockFrom={lockFrom} open={open}>
        <ActionButton label={t('emailChange.lock')} busyLabel={t('emailChange.locking')} run={lockEmailChangeAction} />
      </EmailLock>
    </section>
  );
}

/** Changing your email address (Phase 10). Shown only while the server can send email. */
export function EmailChangeForm({ email, pending: waiting }: { email: string; pending: EmailChangeStatus['pending'] }) {
  const t = useT();
  const [state, action, busy] = useActionState<AccountFormState, FormData>(requestEmailChangeAction, null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);
  return (
    <section className="card narrow" aria-labelledby="email-change-heading">
      <h3 id="email-change-heading">{t('emailChange.title')}</h3>
      <p className="muted">{t('emailChange.intro', { email })}</p>
      {waiting && (
        <div className="notice info" role="note" data-testid="email-change-pending">
          <p>
            {t.rich('emailChange.pending', { email: waiting.newEmail, until: t.when(waiting.expiresAt) }, { b: (text) => <strong>{text}</strong> })}
          </p>
          <ActionButton label={t('emailChange.cancel')} busyLabel={t('emailChange.cancelling')} secondary run={cancelEmailChangeAction} />
        </div>
      )}
      <form action={action}>
        {state && (
          <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'} data-testid="email-change-outcome">
            {state.message}
          </p>
        )}
        <label htmlFor="new-email">{t('emailChange.newEmail')}</label>
        <input id="new-email" name="newEmail" type="email" autoComplete="email" maxLength={254} required />
        {issue('newEmail') && <p className="field-error">{issue('newEmail')}</p>}
        <label htmlFor="email-change-password">{t('emailChange.currentPassword')}</label>
        <input id="email-change-password" name="currentPassword" type="password" autoComplete="current-password" maxLength={128} required />
        {issue('currentPassword') && <p className="field-error">{issue('currentPassword')}</p>}
        <button className="button" type="submit" disabled={busy}>
          {busy ? t('emailChange.sending') : t('emailChange.send')}
        </button>
      </form>
    </section>
  );
}
