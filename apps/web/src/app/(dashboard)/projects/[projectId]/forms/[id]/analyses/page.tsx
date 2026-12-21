import { isPersonalQuestion, type AnalysisView, type ProjectAi, type FormDetail, type Question } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AiBlockedNotice } from '../../../../../../../components/project-ai';
import { AutoRefresh } from '../../../../../../../components/auto-refresh';
import { FormTabs } from '../../../../../../../components/form-tabs';
import { StatusBadge } from '../../../../../../../components/status-badge';
import { inProgress } from '../../../../../../../lib/format';
import { load, requireLead } from '../../../../../../../lib/server';
import { getT } from '../../../../../../../i18n/server';

export default async function AnalysesPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const t = await getT();
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [form, analyses, ai] = await Promise.all([
    load<FormDetail>(`${base}/forms/${id}`, accessToken),
    load<AnalysisView[]>(`${base}/analyses?formId=${id}&limit=20`, accessToken),
    load<ProjectAi>(`${base}/ai`, accessToken),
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
        <Link href={`${base}/forms`}>{t('themes.allForms')}</Link>
      </p>
      <h1>{form.title}</h1>
      <FormTabs base={base} formId={form.id} current="analyses" />
      <AutoRefresh active={analyses.some((a) => inProgress(a.status))} />

      <p className="muted">
        {t('themes.aiModelGroupsAnswersOpen')}
      </p>
      <AiBlockedNotice ai={ai} settingsPath={`${base}/settings#ai`} />

      <h2>{t('themes.openQuestions')}</h2>
      {questions.length === 0 ? (
        <p className="muted">{t('themes.publishedFormHasNoText')}</p>
      ) : (
        <ul className="card plain-list">
          {questions.map((q) => (
            <li key={q.id}>
              <span>{q.label}</span>{' '}
              {isPersonalQuestion(q) ? (
                <span className="muted">{t('themes.personalNeverSentAnalysis')}</span>
              ) : (
                <Link href={`${base}/forms/${form.id}/analyses/preview?question=${encodeURIComponent(q.id)}`}>
                  {t('themes.previewAnalyse')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>{t('themes.analyses')}</h2>
      {analyses.length === 0 ? (
        <p className="muted">{t('themes.noneYet')}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('themes.question')}</th>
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
                <tr key={a.id}>
                  <td>{a.questionLabel}</td>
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
