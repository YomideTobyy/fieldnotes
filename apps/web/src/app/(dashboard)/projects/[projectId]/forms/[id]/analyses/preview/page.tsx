import { stableIdSchema, type FormDetail, type ProjectAi, type RedactionPreview } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AiBlockedNotice } from '../../../../../../../../components/project-ai';
import { ActionButton } from '../../../../../../../../components/action-button';
import { services, requireLead, load } from '../../../../../../../../lib/server';
import { requestAnalysisAction } from '../../../data-actions';
import { getT } from '../../../../../../../../i18n/server';
import { removedText } from '../../../../../../../../i18n/labels';

/**
 * Before any AI request: the most recent answers as they are, and exactly as
 * they would be sent (personal details replaced). Loading this page sends
 * nothing anywhere.
 */
export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getT();
  const { projectId, id } = await params;
  const { question } = await searchParams;
  if (!z.uuid().safeParse(id).success || !stableIdSchema.safeParse(question).success) notFound();
  const questionId = question as string;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [form, ai] = await Promise.all([
    load<FormDetail>(`${base}/forms/${id}`, accessToken),
    load<ProjectAi>(`${base}/ai`, accessToken),
  ]);
  const reply = await services().api.send(
    'GET',
    `${base}/forms/${id}/questions/${encodeURIComponent(questionId)}/redaction-preview?limit=10`,
    accessToken,
  );
  const back = (
    <p>
      <Link href={`${base}/forms/${id}/analyses`}>{t('themes.aiThemesTitle', { title: form.title })}</Link>
    </p>
  );
  if (reply.status !== 200) {
    // E.g. a personal question, or one that is not text: the API says why.
    const message = (reply.body as { message?: string } | null)?.message ?? t('themes.previewFailedStatus', { status: reply.status });
    return (
      <>
        {back}
        <h1>{t('themes.preview')}</h1>
        <p className="notice error" role="alert">
          {message}
        </p>
      </>
    );
  }
  const preview = reply.body as RedactionPreview;
  const removed = removedText(preview.redactions, t);

  return (
    <>
      {back}
      <h1>{t('themes.previewQuestionlabel', { questionLabel: preview.questionLabel })}</h1>
      <p className="muted">
        {t('themes.countAnswersTotalAnalysisSends', { count: preview.answersAvailable, shown: preview.samples.length })}
      </p>
      {removed !== '' && <p className="notice info">{t('themes.removedTheseAnswersValue', { value: removed })}</p>}

      {preview.samples.length === 0 ? (
        <p className="muted">{t('themes.noAnswersYetSoThere')}</p>
      ) : (
        <>
          <div className="card">
            <table className="preview">
              <thead>
                <tr>
                  <th scope="col">{t('themes.answerAsCollected')}</th>
                  <th scope="col">{t('themes.whatWouldBeSent')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.samples.map((s) => (
                  <tr key={s.submissionId}>
                    <td>{s.original}</td>
                    <td data-testid="redacted">{s.redacted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AiBlockedNotice ai={ai} settingsPath={`${base}/settings#ai`} />
          <div className="toolbar">
            <ActionButton
              label={t('themes.runAnalysis')}
              busyLabel={t('themes.starting')}
              disabled={ai.block !== null}
              confirmText={t('themes.sendTheseAnswersPersonalDetails', { provider: ai.providerName })}
              run={requestAnalysisAction.bind(null, project.id, id, questionId)}
            />
          </div>
        </>
      )}
    </>
  );
}
