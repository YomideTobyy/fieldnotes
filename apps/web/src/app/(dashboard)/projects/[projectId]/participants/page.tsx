import type { ParticipantSummary, ProjectMember } from '@fieldnotes/shared';
import Link from 'next/link';
import { CollectInAppNote } from '../../../../../components/collect-in-app-note';
import { load, requireProject } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';

/** The project's participants (a field worker: the ones they added). */
export default async function ParticipantsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { user, accessToken, project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const lead = project.role === 'OWNER';
  const [participants, members] = await Promise.all([
    load<ParticipantSummary[]>(`${base}/participants`, accessToken),
    lead ? load<ProjectMember[]>(`${base}/members`, accessToken) : Promise.resolve([] as ProjectMember[]),
  ]);
  const myPrefix = members.find((m) => m.userId === user.id)?.participantPrefix ?? null;

  return (
    <>
      <h2>{t('participants.participants')}</h2>
      {lead && <CollectInAppNote base={base} myPrefix={myPrefix} />}
      <p className="muted">
        {lead
          ? t('participants.everyoneTakingPartThisStudy')
          : t('participants.participantsYouAddedMobileApp')}
      </p>
      {participants.length === 0 ? (
        <p className="muted" data-testid="no-participants">
          {t('participants.noParticipantsYet')}
        </p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('participants.code')}</th>
                <th scope="col">{t('participants.addedBy')}</th>
                <th scope="col">{t('participants.consent')}</th>
                <th scope="col">{t('participants.recording')}</th>
                <th scope="col">{t('participants.surveys')}</th>
                <th scope="col">{t('participants.interviews')}</th>
                <th scope="col">{t('participants.added')}</th>
              </tr>
            </thead>
            <tbody>
              {participants.map((p) => (
                <tr key={p.id} data-testid="participant-row">
                  <td>
                    <Link href={`${base}/participants/${p.id}`}>{p.code}</Link>
                  </td>
                  <td>{p.createdBy.name}</td>
                  <td>{p.consentDate}</td>
                  <td>{p.recordingConsent ? t('participants.agreed') : <span className="muted">{t('participants.noRecording')}</span>}</td>
                  <td>{p.surveyCount}</td>
                  <td>{p.interviewCount}</td>
                  <td>{t.when(p.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
