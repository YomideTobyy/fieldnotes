import type { AnalysisView } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AutoRefresh } from '../../../../../../components/auto-refresh';
import { StatusBadge } from '../../../../../../components/status-badge';
import { inProgress } from '../../../../../../lib/format';
import { load, requireLead } from '../../../../../../lib/server';
import { getT } from '../../../../../../i18n/server';
import { UNIT } from '../../../../../../i18n/labels';

/** Links shown per theme (the rest are counted). */
const SUBMISSION_LINKS = 12;

export default async function AnalysisPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const t = await getT();
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const analysis = await load<AnalysisView>(`${base}/analyses/${id}`, accessToken);
  const r = analysis.redactions;
  const removed = r ? r.name + r.phone + r.email + r.url + r.idNumber : 0;
  const unit = (count: number) => t(UNIT[analysis.scope], { count });
  const codes = new Map(analysis.participants.map((p) => [p.id, p.code]));
  const back =
    analysis.scope === 'SURVEY_QUESTION' && analysis.formId ? (
      <Link href={`${base}/forms/${analysis.formId}/analyses`}>{t('themes.aiThemesFormtitle', { formTitle: analysis.formTitle })}</Link>
    ) : (
      <Link href={`${base}/themes`}>{t('themes.aiThemes')}</Link>
    );

  return (
    <>
      <p>{back}</p>
      {analysis.scope === 'INTERVIEW_QUESTION' && <p className="muted">{t('themes.interviewQuestionFormtitle', { formTitle: analysis.formTitle })}</p>}
      <h1>{analysis.questionLabel}</h1>
      <AutoRefresh active={inProgress(analysis.status)} />
      <p>
        <StatusBadge status={analysis.status} />{' '}
        <span className="muted">{t('themes.requestedByRequestedbynameCreatedat', { requestedByName: analysis.requestedBy.name, createdAt: t.when(analysis.createdAt) })}</span>
      </p>

      {inProgress(analysis.status) && (
        <p className="notice info" role="status">
          {t('themes.workerAnalysing')}
          {analysis.error ? ` ${t('themes.lastTryError', { error: analysis.error })}` : ''}
        </p>
      )}
      {analysis.outdatedAt && (
        <p className="notice error" role="status" data-testid="analysis-outdated">
          {t('removal.analysisOutdated', { when: t.when(analysis.outdatedAt) })}
          {analysis.quotesRemoved ? ` ${t('removal.quotesRemoved')}` : ''}
        </p>
      )}
      {analysis.status === 'FAILED' && (
        <p className="notice error" role="alert">
          {analysis.error ?? t('themes.analysisFailed')}
        </p>
      )}

      {analysis.result && (
        <>
          <p className="muted">
            {t('themes.basedAnswersanalysedAnswersavailableMany', { analysed: analysis.answersAnalysed, available: unit(analysis.answersAvailable ?? 0) })}
            {analysis.answersAnalysed !== analysis.answersAvailable ? ` ${t('themes.mostRecent')}` : ''}
            {analysis.documentsShortened ? t('themes.documentsshortenedThemShortenedFit', { documentsShortened: analysis.documentsShortened }) : ''}
            {t('themes.countPersonalDetailsRemovedBefore', { count: removed, model: analysis.model })}
          </p>
          <h2>{t('themes.summary')}</h2>
          <p className="card">{analysis.result.summary}</p>

          <h2>{t('themes.themes')}</h2>
          {analysis.result.themes.length === 0 ? (
            <p className="muted">{t('themes.noClearThemesWereFound')}</p>
          ) : (
            analysis.result.themes.map((theme, index) => (
              <section key={index} className="card theme" data-testid="theme">
                <h3>
                  {theme.title} <span className="badge">{unit(theme.answerCount)}</span>
                </h3>
                <p>{theme.description}</p>
                {theme.quotes.map((quote) => (
                  <blockquote key={quote}>{quote}</blockquote>
                ))}
                {theme.participantIds.length > 0 && (
                  <p className="muted small-text" data-testid="theme-participants">
                    {t('themes.participants')}{' '}
                    {theme.participantIds.map((pid, i) => (
                      <span key={pid}>
                        {i > 0 && ', '}
                        {codes.has(pid) ? <Link href={`${base}/participants/${pid}`}>{codes.get(pid)}</Link> : t('themes.participantRemoved')}
                      </span>
                    ))}
                  </p>
                )}
                {theme.submissionIds.length > 0 && (
                  <p className="muted small-text">
                    {analysis.scope === 'SURVEY_QUESTION' ? `${t('themes.answersList')} ` : `${t('themes.surveyResponsesWithoutParticipant')} `}
                    {theme.submissionIds.slice(0, SUBMISSION_LINKS).map((sid, i) => (
                      <span key={sid}>
                        {i > 0 && ', '}
                        <Link href={`${base}/submissions/${sid}`}>{i + 1}</Link>
                      </span>
                    ))}
                    {theme.submissionIds.length > SUBMISSION_LINKS && ` ${t('themes.lengthMore', { length: theme.submissionIds.length - SUBMISSION_LINKS })}`}
                  </p>
                )}
              </section>
            ))
          )}
          <p className="muted small-text">
            {t('themes.themesSuggestionsFromAiModel')}
          </p>
        </>
      )}
    </>
  );
}
