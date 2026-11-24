import { isPersonalQuestion, type AnalysisView, type FormDetail, type Question } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AutoRefresh } from '../../../../../../../components/auto-refresh';
import { FormTabs } from '../../../../../../../components/form-tabs';
import { StatusBadge } from '../../../../../../../components/status-badge';
import { inProgress, when } from '../../../../../../../lib/format';
import { load, requireLead } from '../../../../../../../lib/server';

export default async function AnalysesPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [form, analyses] = await Promise.all([
    load<FormDetail>(`${base}/forms/${id}`, accessToken),
    load<AnalysisView[]>(`${base}/analyses?formId=${id}&limit=20`, accessToken),
  ]);
  const latest = [...form.versions]
    .filter((v) => v.publishedAt !== null)
    .sort((a, b) => b.version - a.version)[0];
  const questions = ((latest?.schemaJson.questions ?? []) as Question[]).filter(
    (q) => q.type === 'short_text' || q.type === 'long_text',
  );

  return (
    <>
      <p>
        <Link href={`${base}/forms`}>&larr; All forms</Link>
      </p>
      <h1>{form.title}</h1>
      <FormTabs base={base} formId={form.id} current="analyses" />
      <AutoRefresh active={analyses.some((a) => inProgress(a.status))} />

      <p className="muted">
        An AI model groups the answers to an open question into themes. Personal details are removed first, and you can
        see exactly what would be sent before anything is.
      </p>

      <h2>Open questions</h2>
      {questions.length === 0 ? (
        <p className="muted">The published form has no text questions to analyse.</p>
      ) : (
        <ul className="card plain-list">
          {questions.map((q) => (
            <li key={q.id}>
              <span>{q.label}</span>{' '}
              {isPersonalQuestion(q) ? (
                <span className="muted">(personal: never sent for analysis)</span>
              ) : (
                <Link href={`${base}/forms/${form.id}/analyses/preview?question=${encodeURIComponent(q.id)}`}>
                  Preview and analyse
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>Analyses</h2>
      {analyses.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Question</th>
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
                <tr key={a.id}>
                  <td>{a.questionLabel}</td>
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
