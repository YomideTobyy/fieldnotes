import type { AnalysisView } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AutoRefresh } from '../../../../../../components/auto-refresh';
import { StatusBadge } from '../../../../../../components/status-badge';
import { inProgress, when } from '../../../../../../lib/format';
import { load, requireLead } from '../../../../../../lib/server';

/** Links shown per theme (the rest are counted). */
const SUBMISSION_LINKS = 12;

/** What one analysed item is, by kind: [one, many]. */
const UNITS: Record<AnalysisView['scope'], [string, string]> = {
  SURVEY_QUESTION: ['answer', 'answers'],
  INTERVIEW_QUESTION: ['interview', 'interviews'],
  PROJECT: ['participant or response', 'participants and responses'],
};

export default async function AnalysisPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const analysis = await load<AnalysisView>(`${base}/analyses/${id}`, accessToken);
  const r = analysis.redactions;
  const removed = r ? r.name + r.phone + r.email + r.url + r.idNumber : 0;
  const [one, many] = UNITS[analysis.scope];
  const codes = new Map(analysis.participants.map((p) => [p.id, p.code]));
  const back =
    analysis.scope === 'SURVEY_QUESTION' && analysis.formId ? (
      <Link href={`${base}/forms/${analysis.formId}/analyses`}>&larr; AI themes: {analysis.formTitle}</Link>
    ) : (
      <Link href={`${base}/themes`}>&larr; AI themes</Link>
    );

  return (
    <>
      <p>{back}</p>
      {analysis.scope === 'INTERVIEW_QUESTION' && <p className="muted">{`Interview question, ${analysis.formTitle}`}</p>}
      <h1>{analysis.questionLabel}</h1>
      <AutoRefresh active={inProgress(analysis.status)} />
      <p>
        <StatusBadge status={analysis.status} />{' '}
        <span className="muted">{`Requested by ${analysis.requestedBy.name}, ${when(analysis.createdAt)} UTC`}</span>
      </p>

      {inProgress(analysis.status) && (
        <p className="notice info" role="status">
          {`The worker is analysing the ${many}. This page updates by itself.`}
          {analysis.error ? ` Last try: ${analysis.error}` : ''}
        </p>
      )}
      {analysis.status === 'FAILED' && (
        <p className="notice error" role="alert">
          {analysis.error ?? 'The analysis failed.'}
        </p>
      )}

      {analysis.result && (
        <>
          <p className="muted">
            {`Based on ${analysis.answersAnalysed} of ${analysis.answersAvailable} ${many}`}
            {analysis.answersAnalysed !== analysis.answersAvailable ? ' (the most recent)' : ''}
            {analysis.documentsShortened ? `, ${analysis.documentsShortened} of them shortened to fit` : ''}
            {`; ${removed} personal ${removed === 1 ? 'detail' : 'details'} removed before sending; model ${analysis.model}.`}
          </p>
          <h2>Summary</h2>
          <p className="card">{analysis.result.summary}</p>

          <h2>Themes</h2>
          {analysis.result.themes.length === 0 ? (
            <p className="muted">No clear themes were found.</p>
          ) : (
            analysis.result.themes.map((theme, index) => (
              <section key={index} className="card theme" data-testid="theme">
                <h3>
                  {theme.title} <span className="badge">{`${theme.answerCount} ${theme.answerCount === 1 ? one : many}`}</span>
                </h3>
                <p>{theme.description}</p>
                {theme.quotes.map((quote) => (
                  <blockquote key={quote}>{quote}</blockquote>
                ))}
                {theme.participantIds.length > 0 && (
                  <p className="muted small-text" data-testid="theme-participants">
                    Participants:{' '}
                    {theme.participantIds.map((pid, i) => (
                      <span key={pid}>
                        {i > 0 && ', '}
                        {codes.has(pid) ? <Link href={`${base}/participants/${pid}`}>{codes.get(pid)}</Link> : 'removed'}
                      </span>
                    ))}
                  </p>
                )}
                {theme.submissionIds.length > 0 && (
                  <p className="muted small-text">
                    {analysis.scope === 'SURVEY_QUESTION' ? 'Answers: ' : 'Survey responses without a participant: '}
                    {theme.submissionIds.slice(0, SUBMISSION_LINKS).map((sid, i) => (
                      <span key={sid}>
                        {i > 0 && ', '}
                        <Link href={`${base}/submissions/${sid}`}>{i + 1}</Link>
                      </span>
                    ))}
                    {theme.submissionIds.length > SUBMISSION_LINKS && ` and ${theme.submissionIds.length - SUBMISSION_LINKS} more`}
                  </p>
                )}
              </section>
            ))
          )}
          <p className="muted small-text">
            {`Themes are suggestions from an AI model: check them against the ${many} before relying on them. Quotes are checked to appear word for word in what was sent.`}
          </p>
        </>
      )}
    </>
  );
}
