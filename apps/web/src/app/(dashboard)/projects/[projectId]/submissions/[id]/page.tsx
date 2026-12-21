import { formatAnswer, surveyReference, type FormDetail, type Question, type SubmissionView, type SyncFormsResponse } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ItemActions } from '../../../../../../components/item-actions';
import { load, requireProject } from '../../../../../../lib/server';
import { getT } from '../../../../../../i18n/server';

/**
 * One interview: every answer next to its question, as worded in the version
 * the field worker used (labels can change in later versions; ids don't).
 * Research leads read the form; a field worker can't (forms are managed by
 * leads), so their page uses the published versions their phone downloads.
 */
export default async function SubmissionPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const t = await getT();
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const submission = await load<SubmissionView>(`${base}/submissions/${id}`, accessToken);
  const questions = (
    project.role === 'OWNER'
      ? (await load<FormDetail>(`${base}/forms/${submission.formId}`, accessToken)).versions.find(
          (v) => v.id === submission.formVersionId,
        )?.schemaJson.questions
      : (await load<SyncFormsResponse>('/sync/forms', accessToken)).versions.find((v) => v.id === submission.formVersionId)
          ?.schemaJson.questions
  ) as Question[] | undefined ?? [];
  const known = new Set(questions.map((q) => q.id));
  const extra = Object.keys(submission.answers).filter((key) => !known.has(key));

  const shown = (question: Question) => {
    if (!Object.hasOwn(submission.answers, question.id)) return null;
    const raw = submission.answers[question.id];
    if (question.type === 'yes_no' && typeof raw === 'boolean') return t(raw ? 'labels.yes' : 'labels.no');
    if (question.type === 'date' && typeof raw === 'string') return t.day(raw);
    const value = formatAnswer(question, raw);
    return value === '' ? null : String(value);
  };

  return (
    <>
      <p>
        <Link href={`${base}/submissions?formId=${submission.formId}`}>{t('submissions.submissionsFormtitle', { formTitle: submission.formTitle })}</Link>
      </p>
      <div className="item-row">
        <h1>{t('submissions.submission')}</h1>
        {project.role === 'OWNER' && (
          <ItemActions
            projectId={project.id}
            kind="SURVEY"
            id={submission.id}
            name={`${submission.formTitle} (v${submission.version})`}
            code={submission.participant ? { value: submission.participant.code, isParticipant: true } : { value: surveyReference(submission.id), isParticipant: false }}
            leaveTo={submission.participant ? `${base}/participants/${submission.participant.id}` : `${base}/submissions?formId=${submission.formId}`}
          />
        )}
      </div>
      <dl className="facts card">
        <dt>{t('submissions.form2')}</dt>
        <dd>{`${submission.formTitle} (v${submission.version})`}</dd>
        <dt>{t('submissions.fieldWorker')}</dt>
        <dd>{submission.enumeratorName}</dd>
        <dt>{t('submissions.collected')}</dt>
        <dd>{t.when(submission.collectedAt)}</dd>
        <dt>{t('submissions.received')}</dt>
        <dd>{t.when(submission.receivedAt)}</dd>
        {submission.participant && (
          <>
            <dt>{t('submissions.participant')}</dt>
            <dd>
              <Link href={`${base}/participants/${submission.participant.id}`}>{submission.participant.code}</Link>
            </dd>
          </>
        )}
        <dt>{t('submissions.reference')}</dt>
        <dd className="mono">{surveyReference(submission.id)}</dd>
        <dt>{t('submissions.id')}</dt>
        <dd className="mono">{submission.id}</dd>
      </dl>

      <h2>{t('submissions.answers')}</h2>
      <dl className="answers card">
        {questions.map((q) => {
          const value = shown(q);
          return (
            <div key={q.id}>
              <dt>{q.label}</dt>
              <dd className={value === null ? 'muted' : undefined}>{value ?? t('submissions.noAnswer')}</dd>
            </div>
          );
        })}
        {extra.map((key) => (
          <div key={key}>
            <dt className="mono">{key}</dt>
            <dd>{JSON.stringify(submission.answers[key])}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
