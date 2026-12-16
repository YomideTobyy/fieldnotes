import { getT } from '../i18n/server';
import { ActionButton } from './action-button';

/**
 * "Email" on the Accounts page: whether this server can send email (password
 * recovery, address changes), and a test button while it can. Closed until
 * the platform owner opens it.
 */
export async function EmailPanel({
  on,
  email,
  run,
}: {
  on: boolean;
  email: string;
  run: () => Promise<{ ok: true } | { ok: false; message: string }>;
}) {
  const t = await getT();
  return (
    <details className="card" data-testid="email-panel">
      <summary>{t(on ? 'email.summaryOn' : 'email.summaryOff')}</summary>
      {on ? (
        <>
          <p className="muted">{t('email.passwordRecoveryByEmailSend', { email })}</p>
          <ActionButton label={t('email.sendTestEmail')} busyLabel={t('email.sending')} secondary run={run} />
        </>
      ) : (
        <p className="notice error" role="note" data-testid="email-off-warning">
          {t.rich('email.passwordRecoveryByEmailOff', {}, { b: (text) => <strong>{text}</strong> })}
        </p>
      )}
    </details>
  );
}
