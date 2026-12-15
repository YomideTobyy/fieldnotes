import { PASSWORD_RESET_METHOD_LABELS, type PasswordResetAuditEntry } from '@fieldnotes/shared';
import { when } from '../lib/format';

/**
 * The reset record of one account (Phase 9): who reset the password, when and
 * how. It can't be changed or deleted, so a reset is never hidden: the person
 * sees it on their Account page, the platform owner on the Accounts page.
 */
export function PasswordResetRecord({ entries, empty }: { entries: PasswordResetAuditEntry[]; empty: string }) {
  if (entries.length === 0) return <p className="muted">{empty}</p>;
  return (
    <table data-testid="password-reset-record">
      <thead>
        <tr>
          <th scope="col">When (UTC)</th>
          <th scope="col">What</th>
          <th scope="col">By</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.id}>
            <td>{when(entry.createdAt)}</td>
            <td>
              {entry.event === 'LINK_CREATED' ? 'Link made: ' : 'Password changed: '}
              {PASSWORD_RESET_METHOD_LABELS[entry.method].toLowerCase()}
              {entry.projectName && <span className="muted">{` (project ${entry.projectName})`}</span>}
            </td>
            <td>
              {entry.actor ? (
                `${entry.actor.name} (${entry.actor.email})`
              ) : (
                <span className="muted">{entry.byResearchLead ? 'a research lead' : 'themselves / the server'}</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
