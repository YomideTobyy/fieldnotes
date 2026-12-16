import type { FormSummary, ParticipantSummary, ProjectMember } from '@fieldnotes/shared';
import Link from 'next/link';
import { load, requireProject } from '../../../../lib/server';
import { getT } from '../../../../i18n/server';

/**
 * A project's front page: how the fieldwork stands, at a glance, and the next
 * things to do. Research leads see the whole project; field workers their own.
 */
export default async function ProjectOverview({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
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
      <h1>{t('home.overview')}</h1>
      {project.description && <p className="muted">{project.description}</p>}

      <div className="stat-grid">
        <Link className="stat card" href={`${base}/participants`}>
          <span className="stat-number" data-testid="stat-participants">{participants.length}</span>
          <span className="muted">{lead ? t('home.participants') : t('home.myParticipants')}</span>
        </Link>
        <Link className="stat card" href={`${base}/submissions`}>
          <span className="stat-number">{surveys}</span>
          <span className="muted">{t('home.surveysParticipants')}</span>
        </Link>
        <Link className="stat card" href={`${base}/participants`}>
          <span className="stat-number">{interviews}</span>
          <span className="muted">{t('home.recordedInterviews')}</span>
        </Link>
        {lead && (
          <Link className="stat card" href={`${base}/team`}>
            <span className="stat-number">{fieldWorkers.length}</span>
            <span className="muted">{t('home.fieldWorkers')}</span>
          </Link>
        )}
      </div>

      {lead ? (
        <>
          <h2>{t('home.nextSteps')}</h2>
          <ul className="card checklist">
            <li>
              {published.length === 0 ? (
                <>
                  {t.rich('home.createSurveyInterviewGuidePublish', {}, { link: (text) => <Link href={`${base}/forms/new`}>{text}</Link> })}
                </>
              ) : (
                t('home.publishedForms', {
                  count: published.length,
                  guides: t('home.interviewGuides', { count: published.filter((f) => f.kind === 'INTERVIEW_GUIDE').length }),
                })
              )}{' '}
              {published.length > 0 && <Link href={`${base}/forms`}>{t('home.forms')}</Link>}
            </li>
            <li>
              {project.joinCode
                ? t.rich('home.fieldWorkersJoinWithCode', { code: project.joinCode }, { code: (text) => <strong className="code">{text}</strong> })
                : t('home.joiningByCodeOff')}{' '}
              <Link href={`${base}/team`}>{project.joinCode ? t('home.team') : t('home.turnTeam')}</Link>
            </li>
            {withoutPrefix.length > 0 && (
              <li>
                {t.rich('home.fieldWorkersWithoutPrefix', { count: withoutPrefix.length }, { link: (text) => <Link href={`${base}/team`}>{text}</Link> })}
              </li>
            )}
            <li>
              {t.rich('home.transcriptsGoBesideEachInterview', {}, { link: (text) => <Link href={`${base}/participants`}>{text}</Link>, link2: (text) => <Link href={`${base}/themes`}>{text}</Link> })}
            </li>
          </ul>
        </>
      ) : (
        <p className="card">
          {t('home.participantsSurveysInterviewsCollectedFieldnotes')}
        </p>
      )}
    </>
  );
}
