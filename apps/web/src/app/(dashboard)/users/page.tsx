import type { PlatformAi, PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EmailPanel } from '../../../components/email-status';
import { PlatformAiPanel } from '../../../components/platform-ai-panel';
import { load, requireAdmin, services } from '../../../lib/server';
import { testEmailAction } from './actions';
import { getT } from '../../../i18n/server';

/** Every account on this server: for the platform owner only. */
export default async function UsersPage() {
  const t = await getT();
  const { user: me, accessToken } = await requireAdmin();
  if (!me.isPlatformOwner) notFound();
  const [users, recovery, ai] = await Promise.all([
    load<PublicUser[]>('/users', accessToken),
    services().api.recoveryOptions(),
    load<PlatformAi>('/admin/ai', accessToken),
  ]);
  const sorted = [...users].sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      Number(b.isPlatformOwner) - Number(a.isPlatformOwner) ||
      a.name.localeCompare(b.name),
  );

  return (
    <>
      <h1>{t('accounts.accounts')}</h1>
      <p className="muted">
        {t('accounts.everyAccountThisServerWhat')}
      </p>
      <EmailPanel on={recovery.email} email={me.email} run={testEmailAction} />
      <PlatformAiPanel ai={ai} />
      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('accounts.name')}</th>
              <th scope="col">{t('accounts.email')}</th>
              <th scope="col">{t('accounts.status')}</th>
              <th scope="col">{t('accounts.since')}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((u) => (
              <tr key={u.id} data-testid="user-row">
                <td>
                  <Link href={`/users/${u.id}`}>{u.name}</Link>
                  {u.id === me.id && <span className="muted">{' '}{t('accounts.you')}</span>}
                  {u.isPlatformOwner && <span className="badge">{' '}{t('accounts.platformOwner')}</span>}
                </td>
                <td>{u.email}</td>
                <td>{u.isActive ? <span className="badge live">{t('accounts.active')}</span> : <span className="badge failed">{t('accounts.deactivated')}</span>}</td>
                <td>{t.when(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
