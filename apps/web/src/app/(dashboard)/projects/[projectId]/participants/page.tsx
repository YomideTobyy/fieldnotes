import type { ParticipantSummary, ProjectMember } from '@fieldnotes/shared';
import Link from 'next/link';
import { CollectInAppNote } from '../../../../../components/collect-in-app-note';
import { when } from '../../../../../lib/format';
import { load, requireProject } from '../../../../../lib/server';

/** The project's participants (a field worker: the ones they added). */
export default async function ParticipantsPage({ params }: { params: Promise<{ projectId: string }> }) {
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
      <h2>Participants</h2>
      {lead && <CollectInAppNote base={base} myPrefix={myPrefix} />}
      <p className="muted">
        {lead
          ? 'Everyone taking part in this study, with their consent, surveys and interviews. Field workers add participants in the mobile app; each gets a code from the field worker\'s prefix (set on the Team page).'
          : 'The participants you added in the mobile app.'}
      </p>
      {participants.length === 0 ? (
        <p className="muted" data-testid="no-participants">
          No participants yet.
        </p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Added by</th>
                <th scope="col">Consent</th>
                <th scope="col">Recording</th>
                <th scope="col">Surveys</th>
                <th scope="col">Interviews</th>
                <th scope="col">Added (UTC)</th>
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
                  <td>{p.recordingConsent ? 'Agreed' : <span className="muted">No recording</span>}</td>
                  <td>{p.surveyCount}</td>
                  <td>{p.interviewCount}</td>
                  <td>{when(p.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
