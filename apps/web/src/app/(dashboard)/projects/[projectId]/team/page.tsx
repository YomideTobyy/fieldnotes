import { formatJoinCode, PROJECT_ROLE_LABELS, type ProjectMember } from '@fieldnotes/shared';
import { ActionButton } from '../../../../../components/action-button';
import { ResetLinkButton } from '../../../../../components/reset-link-button';
import { when } from '../../../../../lib/format';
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

/** A project's people, and the join code field workers use to join it (research leads only). */
export default async function TeamPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { user, accessToken, project } = await requireLead(projectId);
  const members = await load<ProjectMember[]>(`/projects/${project.id}/members`, accessToken);
  const leads = members.filter((m) => m.role === 'OWNER').length;
  const { publicApiUrl } = webEnv();

  return (
    <>
      <h2>Team</h2>
      <section className="card" aria-labelledby="join-code-heading">
        <h3 id="join-code-heading">Join code</h3>
        {project.joinCode ? (
          <>
            <p>Field workers type this code in the mobile app (Join a project) to join this project:</p>
            <p className="join-code" data-testid="join-code">
              {formatJoinCode(project.joinCode)}
            </p>
            {publicApiUrl && (
              <p data-testid="server-address">
                {'In the app’s "Server address" box they type: '}
                <strong className="code">{publicApiUrl}</strong>
              </p>
            )}
            <p className="muted">
              Share it with your field team only: anyone with the code can join as a field worker. A new code stops the
              old one from working; people who already joined stay.{' '}
              {project.joinCodeCreatedAt && `Made ${when(project.joinCodeCreatedAt)} (UTC).`}
            </p>
            <ActionButton
              label="New code"
              busyLabel="Making a new code..."
              confirmText="Make a new code? The current one stops working at once."
              run={replaceJoinCodeAction.bind(null, project.id)}
            />{' '}
            <ActionButton
              label="Turn off joining"
              busyLabel="Turning off..."
              secondary
              confirmText="Turn off joining by code? Nobody can join this project until you turn it on again."
              run={turnOffJoinCodeAction.bind(null, project.id)}
            />
          </>
        ) : (
          <>
            <p className="muted" data-testid="join-code-off">
              Joining by code is off. Turn it on to get a code your field team can use to join this project in the mobile
              app.
            </p>
            <ActionButton label="Turn on joining" busyLabel="Turning on..." run={replaceJoinCodeAction.bind(null, project.id)} />
          </>
        )}
      </section>

      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Participant prefix</th>
              <th scope="col">Joined (UTC)</th>
              <th scope="col">
                <span className="sr-only">Change</span>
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
                    {m.userId === user.id && <span className="muted"> (you)</span>}
                    {!m.isActive && <span className="badge failed"> deactivated</span>}
                  </td>
                  <td>{m.email}</td>
                  <td>{PROJECT_ROLE_LABELS[m.role]}</td>
                  <td>
                    <PrefixForm projectId={project.id} userId={m.userId} name={m.name} prefix={m.participantPrefix} />
                  </td>
                  <td>{when(m.joinedAt)}</td>
                  <td className="actions">
                    {lastLead ? (
                      <span className="muted">The only research lead</span>
                    ) : (
                      <>
                        <ActionButton
                          label={m.role === 'OWNER' ? 'Make field worker' : 'Make research lead'}
                          busyLabel="Changing..."
                          secondary
                          confirmText={
                            m.role === 'OWNER'
                              ? `Make ${m.name} a field worker? They can no longer manage this project.`
                              : `Make ${m.name} a research lead? They can manage forms, people and all submissions.`
                          }
                          run={setMemberRoleAction.bind(null, project.id, m.userId, m.role === 'OWNER' ? 'COLLECTOR' : 'OWNER')}
                        />{' '}
                        <ActionButton
                          label="Remove"
                          busyLabel="Removing..."
                          secondary
                          confirmText={`Remove ${m.name} from ${project.name}? They lose access at once (their submissions stay). If joining by code is on, the code is replaced so they can't rejoin with it: share the new one with your team.`}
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
        Research leads manage forms, people and the join code, and see every submission. Field workers collect
        interviews with the mobile app and see only their own. A participant prefix (e.g. TO) lets someone add
        participants in the app, numbered TO-001, TO-002...: give each person collecting data their own.
      </p>
      <p className="muted">
        Forgotten password? <strong>Reset link</strong> makes a one-time link for a field worker to choose a new
        password; you send it to them yourself. It works only for people whose every project you lead, and never for
        research leads: they can use email recovery ("Forgot password?") if this server has it. The platform owner
        can't make links or set passwords; with email on, they can only have the reset email sent to the person.
      </p>
    </>
  );
}
