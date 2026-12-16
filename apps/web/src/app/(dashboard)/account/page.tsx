import type { EmailChangeRecordEntry, EmailChangeStatus, PasswordResetAuditEntry, ProjectSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { PasswordResetRecord } from '../../../components/password-reset-record';
import { load, requireUser } from '../../../lib/server';
import { LeaveProjectButton, NameForm, PasswordForm, SignOutOthersForm } from './account-forms';
import { EmailChangeForm, LockEmailChange } from './email-change';
import { PreferencesForm } from './preferences-form';
import { getDeviceTimeZone, getPreferences, getT } from '../../../i18n/server';
import { EMAIL_EVENT, ROLE } from '../../../i18n/labels';

// Your own account (Phase 9): for everyone who is signed in. Everything here
// changes only your own account; the API takes "who" from your sign-in.

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getT();
  const { user, accessToken } = await requireUser();
  const [projects, resets, emailChange, emailHistory, preferences, deviceTimeZone] = await Promise.all([
    load<ProjectSummary[]>('/projects', accessToken),
    load<PasswordResetAuditEntry[]>('/me/password-resets', accessToken),
    load<EmailChangeStatus>('/me/email-change', accessToken),
    load<EmailChangeRecordEntry[]>('/me/email-change/history', accessToken),
    getPreferences(),
    getDeviceTimeZone(),
  ]);
  const now = new Date();
  const left = (await searchParams).left === '1';

  return (
    <>
      <h1>{t('account.yourAccount')}</h1>
      <p className="muted">
        {t.rich('account.signedAsEmailValue', { email: user.email, value: user.isPlatformOwner ? ` ${t('account.platformOwnerYouManageAccounts')}` : '' }, { b: (text) => <strong>{text}</strong> })}
      </p>
      {left && (
        <p className="notice info" role="status">
          {t('account.youLeftProject')}
        </p>
      )}

      <PreferencesForm preferences={preferences} deviceTimeZone={deviceTimeZone} now={now.toISOString()} />
      <NameForm name={user.name} />
      {/* One change at a time: while the last one can be undone, there is only the lock. */}
      {emailChange.undoUntil ? (
        <LockEmailChange
          until={emailChange.undoUntil}
          lockFrom={emailChange.lockFrom}
          open={emailChange.lockFrom !== null && new Date(emailChange.lockFrom) <= now}
        />
      ) : (
        emailChange.available && <EmailChangeForm email={user.email} pending={emailChange.pending} />
      )}
      <PasswordForm />
      <SignOutOthersForm />

      <section className="card" aria-labelledby="projects-heading">
        <h3 id="projects-heading">{t('account.yourProjects')}</h3>
        {projects.length === 0 ? (
          <p className="muted">{t('account.youNotAnyProject')}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('account.project')}</th>
                <th scope="col">{t('account.yourRole')}</th>
                <th scope="col">
                  <span className="sr-only">{t('account.leave')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {projects.map((project) => (
                <tr key={project.id} data-testid="account-project">
                  <td>
                    <Link href={`/projects/${project.id}`}>{project.name}</Link>
                  </td>
                  <td>{t(ROLE[project.role])}</td>
                  <td>
                    <LeaveProjectButton projectId={project.id} projectName={project.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted">
          {t('account.projectAlwaysKeepsAtLeast')}
        </p>
      </section>
      <section className="card" aria-labelledby="resets-heading">
        <h3 id="resets-heading">{t('account.passwordResetsYourAccount')}</h3>
        <p className="muted">{t('account.everyResetYourPasswordBy')}</p>
        <PasswordResetRecord entries={resets} empty={t('account.nobodyHasResetYourPassword')} />
      </section>
      <section className="card" aria-labelledby="email-history-heading">
        <h3 id="email-history-heading">{t('emailChange.historyTitle')}</h3>
        <p className="muted">{t('emailChange.historyIntro')}</p>
        {emailHistory.length === 0 ? (
          <p className="muted">{t('emailChange.historyNone')}</p>
        ) : (
          <table data-testid="email-history">
            <thead>
              <tr>
                <th scope="col">{t('resetRecord.when')}</th>
                <th scope="col">{t('resetRecord.what')}</th>
              </tr>
            </thead>
            <tbody>
              {emailHistory.map((entry) => (
                <tr key={entry.id}>
                  <td>{t.when(entry.createdAt)}</td>
                  <td>{t(EMAIL_EVENT[entry.event])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
