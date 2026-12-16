import { type PasswordResetAuditEntry } from '@fieldnotes/shared';
import { getT } from '../i18n/server';
import { RESET_METHOD } from '../i18n/labels';

/**
 * The reset record of one account (Phase 9): who reset the password, when and
 * how. It can't be changed or deleted, so a reset is never hidden: the person
 * sees it on their Account page, the platform owner on the Accounts page.
 */
export async function PasswordResetRecord({ entries, empty }: { entries: PasswordResetAuditEntry[]; empty: string }) {
  const t = await getT();
  if (entries.length === 0) return <p className="muted">{empty}</p>;
  return (
    <table data-testid="password-reset-record">
      <thead>
        <tr>
          <th scope="col">{t('resetRecord.when')}</th>
          <th scope="col">{t('resetRecord.what')}</th>
          <th scope="col">{t('resetRecord.by')}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.id}>
            <td>{t.when(entry.createdAt)}</td>
            <td>
              {t(entry.event === 'LINK_CREATED' ? 'resetRecord.linkMade' : 'resetRecord.passwordChanged', { method: t(RESET_METHOD[entry.method]) })}
              {entry.projectName && <span className="muted">{` ${t('resetRecord.projectProjectname', { projectName: entry.projectName })}`}</span>}
            </td>
            <td>
              {entry.actor ? (
                `${entry.actor.name} (${entry.actor.email})`
              ) : (
                <span className="muted">{entry.byResearchLead ? t('resetRecord.researchLead') : t('resetRecord.themselvesServer')}</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
