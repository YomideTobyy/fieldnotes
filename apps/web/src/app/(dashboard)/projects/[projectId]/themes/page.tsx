import type { AnalysisScope, AnalysisView, FormDetail, FormSummary, Question } from '@fieldnotes/shared';
import Link from 'next/link';
import { AutoRefresh } from '../../../../../components/auto-refresh';
import { StatusBadge } from '../../../../../components/status-badge';
import { inProgress, when } from '../../../../../lib/format';
import { load, requireLead } from '../../../../../lib/server';

const SCOPE_LABELS: Record<AnalysisScope, string> = {
  SURVEY_QUESTION: 'Survey question',
  INTERVIEW_QUESTION: 'Interview question',
  PROJECT: 'Everything',
};

/**
 * AI themes for the whole project (Phase 7): across everything collected, or
 * one interview question across all its interviews. Survey questions keep
 * their own page (each survey's AI themes tab). Nothing is sent from this
 * page: each analysis starts from a preview of exactly what it would send.
 */
export default async function ThemesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [forms, analyses] = await Promise.all([
    load<FormSummary[]>(`${base}/forms`, accessToken),
    load<AnalysisView[]>(`${base}/analyses?limit=50`, accessToken),
  ]);
  const published = forms.filter((f) => f.latestVersion?.isPublished || f.latestVersion?.publishedAt);
  const guides = await Promise.all(
    published.filter((f) => f.kind === 'INTERVIEW_GUIDE').map((f) => load<FormDetail>(`${base}/forms/${f.id}`, accessToken)),
  );
  const surveys = published.filter((f) => f.kind === 'SURVEY');

  return (
    <>
      <h1>AI themes</h1>
      <AutoRefresh active={analyses.some((a) => inProgress(a.status))} />
      <p className="muted">
        An AI model reads what was collected and suggests themes, each linked to the participants it came from. Obvious
        personal details (names of your team, phone numbers, emails, ID numbers) are removed first, and every analysis
        starts from a preview of exactly what would be sent. Each analysis is one paid request.
      </p>

      <h2>Across everything</h2>
      <div className="card">
        <p>
          Every participant&apos;s survey answers, the interviewers&apos; notes and the interview transcripts, read together.
        </p>
        <Link href={`${base}/themes/preview`} data-testid="preview-project">
          Preview and analyse
        </Link>
      </div>

      <h2>Interview questions</h2>
      {guides.length === 0 ? (
        <p className="muted">No published interview guide yet.</p>
      ) : (
        guides.map((g) => {
          const latest = [...g.versions].filter((v) => v.publishedAt !== null).sort((a, b) => b.version - a.version)[0];
          const questions = (latest?.schemaJson.questions ?? []) as Question[];
          return (
            <section key={g.id} className="card">
              <h3>{g.title}</h3>
              <p className="muted">Each question across all its interviews: the notes taken on it, its follow-ups, and the transcripts.</p>
              <ul className="plain-list">
                {questions.map((q) => (
                  <li key={q.id}>
                    <span>{q.label}</span>{' '}
                    <Link href={`${base}/themes/preview?form=${g.id}&question=${encodeURIComponent(q.id)}`}>Preview and analyse</Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}

      <h2>Survey questions</h2>
      {surveys.length === 0 ? (
        <p className="muted">No published survey yet.</p>
      ) : (
        <p>
          {'One open question of a survey at a time, from its AI themes tab: '}
          {surveys.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              <Link href={`${base}/forms/${s.id}/analyses`}>{s.title}</Link>
            </span>
          ))}
          .
        </p>
      )}

      <h2>Analyses</h2>
      {analyses.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">What</th>
                <th scope="col">Kind</th>
                <th scope="col">Requested (UTC)</th>
                <th scope="col">Status</th>
                <th scope="col">Themes</th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {analyses.map((a) => (
                <tr key={a.id} data-testid="analysis-row">
                  <td>{a.formTitle ? `${a.formTitle}: ${a.questionLabel}` : a.questionLabel}</td>
                  <td>{SCOPE_LABELS[a.scope]}</td>
                  <td>{when(a.createdAt)}</td>
                  <td>
                    <StatusBadge status={a.status} />
                  </td>
                  <td>{a.result ? a.result.themes.length : '-'}</td>
                  <td>
                    <Link href={`${base}/analyses/${a.id}`}>Open</Link>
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
