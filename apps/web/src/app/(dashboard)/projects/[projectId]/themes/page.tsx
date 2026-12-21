import type { AnalysisView, FormDetail, FormSummary, ProjectAi, Question } from '@fieldnotes/shared';
import Link from 'next/link';
import { AiBlockedNotice } from '../../../../../components/project-ai';
import { AutoRefresh } from '../../../../../components/auto-refresh';
import { StatusBadge } from '../../../../../components/status-badge';
import { inProgress } from '../../../../../lib/format';
import { load, requireLead } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';
import { SCOPE } from '../../../../../i18n/labels';

/**
 * AI themes for the whole project (Phase 7): across everything collected, or
 * one interview question across all its interviews. Survey questions keep
 * their own page (each survey's AI themes tab). Nothing is sent from this
 * page: each analysis starts from a preview of exactly what it would send.
 */
export default async function ThemesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [forms, analyses, ai] = await Promise.all([
    load<FormSummary[]>(`${base}/forms`, accessToken),
    load<AnalysisView[]>(`${base}/analyses?limit=50`, accessToken),
    load<ProjectAi>(`${base}/ai`, accessToken),
  ]);
  const published = forms.filter((f) => f.latestVersion?.isPublished || f.latestVersion?.publishedAt);
  const guides = await Promise.all(
    published.filter((f) => f.kind === 'INTERVIEW_GUIDE').map((f) => load<FormDetail>(`${base}/forms/${f.id}`, accessToken)),
  );
  const surveys = published.filter((f) => f.kind === 'SURVEY');

  return (
    <>
      <h1>{t('themes.aiThemes2')}</h1>
      <AutoRefresh active={analyses.some((a) => inProgress(a.status))} />
      <p className="muted">
        {t('themes.aiModelReadsWhatWas')}
      </p>
      <AiBlockedNotice ai={ai} settingsPath={`${base}/settings#ai`} />

      <h2>{t('themes.acrossEverything')}</h2>
      <div className="card">
        <p>
          {t('themes.everyParticipantSSurveyAnswers')}
        </p>
        <Link href={`${base}/themes/preview`} data-testid="preview-project">
          {t('themes.previewAnalyse')}
        </Link>
      </div>

      <h2>{t('themes.interviewQuestions')}</h2>
      {guides.length === 0 ? (
        <p className="muted">{t('themes.noPublishedInterviewGuideYet')}</p>
      ) : (
        guides.map((g) => {
          const latest = [...g.versions].filter((v) => v.publishedAt !== null).sort((a, b) => b.version - a.version)[0];
          const questions = (latest?.schemaJson.questions ?? []) as Question[];
          return (
            <section key={g.id} className="card">
              <h3>{g.title}</h3>
              <p className="muted">{t('themes.eachQuestionAcrossAllIts')}</p>
              <ul className="plain-list">
                {questions.map((q) => (
                  <li key={q.id}>
                    <span>{q.label}</span>{' '}
                    <Link href={`${base}/themes/preview?form=${g.id}&question=${encodeURIComponent(q.id)}`}>{t('themes.previewAnalyse')}</Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}

      <h2>{t('themes.surveyQuestions')}</h2>
      {surveys.length === 0 ? (
        <p className="muted">{t('themes.noPublishedSurveyYet')}</p>
      ) : (
        <p>
          {`${t('themes.oneOpenQuestionSurveyAt')} `}
          {surveys.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              <Link href={`${base}/forms/${s.id}/analyses`}>{s.title}</Link>
            </span>
          ))}
          .
        </p>
      )}

      <h2>{t('themes.analyses')}</h2>
      {analyses.length === 0 ? (
        <p className="muted">{t('themes.noneYet')}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('themes.what')}</th>
                <th scope="col">{t('themes.kind')}</th>
                <th scope="col">{t('themes.requested')}</th>
                <th scope="col">{t('themes.status')}</th>
                <th scope="col">{t('themes.themes')}</th>
                <th scope="col">
                  <span className="sr-only">{t('themes.open')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {analyses.map((a) => (
                <tr key={a.id} data-testid="analysis-row">
                  <td>{a.formTitle ? `${a.formTitle}: ${a.questionLabel}` : a.questionLabel}</td>
                  <td>{t(SCOPE[a.scope])}</td>
                  <td>{t.when(a.createdAt)}</td>
                  <td>
                    <StatusBadge status={a.status} />
                    {a.outdatedAt && <span className="badge failed">{` ${t('removal.outOfDate')}`}</span>}
                  </td>
                  <td>{a.result ? a.result.themes.length : '-'}</td>
                  <td>
                    <Link href={`${base}/analyses/${a.id}`}>{t('themes.open')}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
