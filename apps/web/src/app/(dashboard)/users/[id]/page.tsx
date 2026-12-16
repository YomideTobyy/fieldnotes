import type { PasswordResetAuditEntry, PublicUser } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../components/action-button';
import { PasswordResetRecord } from '../../../../components/password-reset-record';
import { load, requireAdmin, services } from '../../../../lib/server';
import { sendResetEmailAction, setActiveAction } from '../actions';
import { EditUserForm } from './user-forms';
import { getT } from '../../../../i18n/server';

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await getT();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user: me, accessToken } = await requireAdmin();
  // The API lists users; there is no single-user route, so find it in the list.
  const users = await load<PublicUser[]>('/users', accessToken);
  const user = users.find((u) => u.id === id.toLowerCase());
  if (!user) notFound();
  const isMe = user.id === me.id;
  const [record, recovery] = await Promise.all([
    load<PasswordResetAuditEntry[]>(`/users/${user.id}/password-resets`, accessToken),
    services().api.recoveryOptions(),
  ]);

  return (
    <>
      <p>
        <Link href="/users">{t('accounts.users')}</Link>
      </p>
      <h1>{user.name}</h1>
      <dl className="facts card">
        <dt>{t('accounts.email')}</dt>
        <dd>{user.email}</dd>
        <dt>{t('accounts.runsThisServer')}</dt>
        <dd>{user.isPlatformOwner ? t('accounts.yesPlatformOwner') : t('accounts.no')}</dd>
        <dt>{t('accounts.status')}</dt>
        <dd>{user.isActive ? <span className="badge live">{t('accounts.active')}</span> : <span className="badge failed">{t('accounts.deactivated')}</span>}</dd>
        <dt>{t('accounts.since')}</dt>
        <dd>{t.when(user.createdAt)}</dd>
      </dl>

      <h2>{t('accounts.name')}</h2>
      <EditUserForm userId={user.id} name={user.name} />

      <h2>{t('accounts.password')}</h2>
      {isMe ? (
        <p className="muted">{t.rich('accounts.changeYourOwnPasswordUse', {}, { link: (text) => <Link href="/account">{text}</Link> })}</p>
      ) : (
        <>
          <p className="muted">
            {t('accounts.youCanTSeeSet', { email: user.email })}
          </p>
          {!recovery.email ? (
            <p className="muted" data-testid="reset-email-off">
              {t('accounts.passwordRecoveryByEmailOff')}
            </p>
          ) : user.isActive ? (
            <ActionButton
              label={t('accounts.sendResetEmail')}
              busyLabel={t('accounts.sending')}
              secondary
              confirmText={t('accounts.sendPasswordResetEmailName', { name: user.name, email: user.email })}
              run={sendResetEmailAction.bind(null, user.id)}
            />
          ) : (
            <p className="muted">{t('accounts.reactivateAccountFirst')}</p>
          )}
        </>
      )}
      <h3>{t('accounts.passwordResetRecord')}</h3>
      <PasswordResetRecord entries={record} empty={t('accounts.noPasswordResetsThisAccount')} />

      <h2>{t('accounts.access')}</h2>
      {isMe ? (
        <p className="muted">{t('accounts.youCanTDeactivateYour')}</p>
      ) : user.isActive ? (
        <>
          <p className="muted">{t('accounts.deactivatingStopsThisUserSigning')}</p>
          <ActionButton
            label={t('accounts.deactivate')}
            busyLabel={t('accounts.deactivating')}
            secondary
            confirmText={t('accounts.deactivateNameTheySignedOut', { name: user.name })}
            run={setActiveAction.bind(null, user.id, false)}
          />
        </>
      ) : (
        <>
          <p className="muted">{t('accounts.reactivatingLetsThisUserSign')}</p>
          <ActionButton label={t('accounts.reactivate')} busyLabel={t('accounts.reactivating')} run={setActiveAction.bind(null, user.id, true)} />
        </>
      )}
    </>
  );
}
