import { formatAnswer, type FormDetail, type Question, type SubmissionView, type SyncFormsResponse } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { when } from '../../../../../../lib/format';
import { load, requireProject } from '../../../../../../lib/server';

/**
 * One interview: every answer next to its question, as worded in the version
 * the field worker used (labels can change in later versions; ids don't).
 * Research leads read the form; a field worker can't (forms are managed by
 * leads), so their page uses the published versions their phone downloads.
 */
export default async function SubmissionPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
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
    const value = formatAnswer(question, submission.answers[question.id]);
    return value === '' ? null : String(value);
  };

  return (
    <>
      <p>
        <Link href={`${base}/submissions?formId=${submission.formId}`}>&larr; Submissions: {submission.formTitle}</Link>
      </p>
      <h1>Submission</h1>
      <dl className="facts card">
        <dt>Form</dt>
        <dd>{`${submission.formTitle} (v${submission.version})`}</dd>
        <dt>Field worker</dt>
        <dd>{submission.enumeratorName}</dd>
        <dt>Collected (UTC)</dt>
        <dd>{when(submission.collectedAt)}</dd>
        <dt>Received (UTC)</dt>
        <dd>{when(submission.receivedAt)}</dd>
        <dt>Id</dt>
        <dd className="mono">{submission.id}</dd>
      </dl>

      <h2>Answers</h2>
      <dl className="answers card">
        {questions.map((q) => {
          const value = shown(q);
          return (
            <div key={q.id}>
              <dt>{q.label}</dt>
              <dd className={value === null ? 'muted' : undefined}>{value ?? 'No answer'}</dd>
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
