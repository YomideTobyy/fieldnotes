import { formatJoinCode, type ProjectMember } from '@fieldnotes/shared';
import { ActionButton } from '../../../../../components/action-button';
import { ResetLinkButton } from '../../../../../components/reset-link-button';
import { webEnv } from '../../../../../lib/env';
import { load, requireLead } from '../../../../../lib/server';
import { PrefixForm } from './prefix-form';
import {
  leadResetLinkAction,
  removeMemberAction,
  replaceJoinCodeAction,
  setMemberRoleAction,
  turnOffJoinCodeAction,
} from '../../actions';
import { getT } from '../../../../../i18n/server';
import { ROLE } from '../../../../../i18n/labels';

/** A project's people, and the join code field workers use to join it (research leads only). */
export default async function TeamPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { user, accessToken, project } = await requireLead(projectId);
  const members = await load<ProjectMember[]>(`/projects/${project.id}/members`, accessToken);
  const leads = members.filter((m) => m.role === 'OWNER').length;
  const { publicApiUrl } = webEnv();

  return (
    <>
      <h2>{t('team.team')}</h2>
      <section className="card" aria-labelledby="join-code-heading">
        <h3 id="join-code-heading">{t('team.joinCode')}</h3>
        {project.joinCode ? (
          <>
            <p>{t('team.fieldWorkersTypeThisCode')}</p>
            <p className="join-code" data-testid="join-code">
              {formatJoinCode(project.joinCode)}
            </p>
            {publicApiUrl && (
              <p data-testid="server-address">
                {`${t('team.appSServerAddressBox')} `}
                <strong className="code">{publicApiUrl}</strong>
              </p>
            )}
            <p className="muted">
              {t('team.shareYourFieldTeamOnly')}
              {project.joinCodeCreatedAt && ` ${t('team.joinCodeMade', { when: t.when(project.joinCodeCreatedAt) })}`}
            </p>
            <ActionButton
              label={t('team.newCode')}
              busyLabel={t('team.makingNewCode')}
              confirmText={t('team.makeNewCodeCurrentOne')}
              run={replaceJoinCodeAction.bind(null, project.id)}
            />{' '}
            <ActionButton
              label={t('team.turnOffJoining')}
              busyLabel={t('team.turningOff')}
              secondary
              confirmText={t('team.turnOffJoiningByCode')}
              run={turnOffJoinCodeAction.bind(null, project.id)}
            />
          </>
        ) : (
          <>
            <p className="muted" data-testid="join-code-off">
              {t('team.joiningByCodeOffTurn')}
            </p>
            <ActionButton label={t('team.turnJoining')} busyLabel={t('team.turning')} run={replaceJoinCodeAction.bind(null, project.id)} />
          </>
        )}
      </section>

      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('team.name')}</th>
              <th scope="col">{t('team.email')}</th>
              <th scope="col">{t('team.role')}</th>
              <th scope="col">{t('team.participantPrefix')}</th>
              <th scope="col">{t('team.joined')}</th>
              <th scope="col">
                <span className="sr-only">{t('team.change')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const lastLead = m.role === 'OWNER' && leads === 1;
              return (
                <tr key={m.userId} data-testid="member-row">
                  <td>
                    {m.name}
                    {m.userId === user.id && <span className="muted">{' '}{t('team.you')}</span>}
                    {!m.isActive && <span className="badge failed">{' '}{t('team.deactivated')}</span>}
                  </td>
                  <td>{m.email}</td>
                  <td>{t(ROLE[m.role])}</td>
                  <td>
                    <PrefixForm projectId={project.id} userId={m.userId} name={m.name} prefix={m.participantPrefix} />
                  </td>
                  <td>{t.when(m.joinedAt)}</td>
                  <td className="actions">
                    {lastLead ? (
                      <span className="muted">{t('team.onlyResearchLead')}</span>
                    ) : (
                      <>
                        <ActionButton
                          label={m.role === 'OWNER' ? t('team.makeFieldWorker') : t('team.makeResearchLead')}
                          busyLabel={t('team.changing')}
                          secondary
                          confirmText={
                            m.role === 'OWNER'
                              ? t('team.makeNameFieldWorkerThey', { name: m.name })
                              : t('team.makeNameResearchLeadThey', { name: m.name })
                          }
                          run={setMemberRoleAction.bind(null, project.id, m.userId, m.role === 'OWNER' ? 'COLLECTOR' : 'OWNER')}
                        />{' '}
                        <ActionButton
                          label={t('team.remove')}
                          busyLabel={t('team.removing')}
                          secondary
                          confirmText={t('team.removeNameFromName2They', { name: m.name, name2: project.name })}
                          run={removeMemberAction.bind(null, project.id, m.userId)}
                        />
                        {m.role === 'COLLECTOR' && m.isActive && m.userId !== user.id && (
                          <ResetLinkButton who={m.name} run={leadResetLinkAction.bind(null, project.id, m.userId)} />
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">
        {t('team.researchLeadsManageFormsPeople')}
      </p>
      <p className="muted">
        {t.rich('team.forgottenPasswordResetLinkMakes', {}, { b: (text) => <strong>{text}</strong> })}
      </p>
    </>
  );
}
