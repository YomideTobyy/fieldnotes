import type { FormSummary, ParticipantSummary, ProjectMember } from '@fieldnotes/shared';
import Link from 'next/link';
import { load, requireProject } from '../../../../lib/server';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * A project's front page: how the fieldwork stands, at a glance, and the next
 * things to do. Research leads see the whole project; field workers their own.
 */
export default async function ProjectOverview({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { accessToken, project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const lead = project.role === 'OWNER';

  const [participants, forms, members] = await Promise.all([
    load<ParticipantSummary[]>(`${base}/participants`, accessToken),
    lead ? load<FormSummary[]>(`${base}/forms`, accessToken) : Promise.resolve([] as FormSummary[]),
    lead ? load<ProjectMember[]>(`${base}/members`, accessToken) : Promise.resolve([] as ProjectMember[]),
  ]);
  const surveys = participants.reduce((sum, p) => sum + p.surveyCount, 0);
  const interviews = participants.reduce((sum, p) => sum + p.interviewCount, 0);
  const published = forms.filter((f) => f.latestVersion?.publishedAt);
  const fieldWorkers = members.filter((m) => m.role === 'COLLECTOR');
  const withoutPrefix = fieldWorkers.filter((m) => !m.participantPrefix && m.isActive);

  return (
    <>
      <h1>Overview</h1>
      {project.description && <p className="muted">{project.description}</p>}

      <div className="stat-grid">
        <Link className="stat card" href={`${base}/participants`}>
          <span className="stat-number" data-testid="stat-participants">{participants.length}</span>
          <span className="muted">{lead ? 'Participants' : 'My participants'}</span>
        </Link>
        <Link className="stat card" href={`${base}/submissions`}>
          <span className="stat-number">{surveys}</span>
          <span className="muted">Surveys with participants</span>
        </Link>
        <Link className="stat card" href={`${base}/participants`}>
          <span className="stat-number">{interviews}</span>
          <span className="muted">Recorded interviews</span>
        </Link>
        {lead && (
          <Link className="stat card" href={`${base}/team`}>
            <span className="stat-number">{fieldWorkers.length}</span>
            <span className="muted">Field workers</span>
          </Link>
        )}
      </div>

      {lead ? (
        <>
          <h2>Next steps</h2>
          <ul className="card checklist">
            <li>
              {published.length === 0 ? (
                <>
                  <Link href={`${base}/forms/new`}>Create a survey or an interview guide</Link> and publish it.
                </>
              ) : (
                `${plural(published.length, 'published form', 'published forms')} (${plural(
                  published.filter((f) => f.kind === 'INTERVIEW_GUIDE').length,
                  'interview guide',
                  'interview guides',
                )}). `
              )}{' '}
              {published.length > 0 && <Link href={`${base}/forms`}>Forms</Link>}
            </li>
            <li>
              {project.joinCode ? (
                <>
                  {'Field workers join with the code '}
                  <strong className="code">{project.joinCode}</strong>
                  {' in the app ("Join a project"). '}
                </>
              ) : (
                'Joining by code is off. '
              )}
              <Link href={`${base}/team`}>{project.joinCode ? 'Team' : 'Turn it on in Team'}</Link>
            </li>
            {withoutPrefix.length > 0 && (
              <li>
                {`${plural(withoutPrefix.length, 'field worker has', 'field workers have')} no participant prefix yet, so they can't add participants: `}
                <Link href={`${base}/team`}>set one in Team</Link>.
              </li>
            )}
            <li>
              Transcripts go beside each interview on a <Link href={`${base}/participants`}>participant&apos;s page</Link>; then
              look for themes in <Link href={`${base}/themes`}>AI themes</Link>.
            </li>
          </ul>
        </>
      ) : (
        <p className="card">
          Participants, surveys and interviews are collected in the FieldNotes app on your phone. Here you can see what
          you have sent.
        </p>
      )}
    </>
  );
}
