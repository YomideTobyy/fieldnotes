import { formatAnswer, type FormDetail, type Question, type SubmissionView } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { when } from '../../../../lib/format';
import { load, requireAdmin } from '../../../../lib/server';

/**
 * One interview: every answer next to its question, as worded in the version
 * the enumerator used (labels can change in later versions; ids don't).
 */
export default async function SubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken } = await requireAdmin();
  const submission = await load<SubmissionView>(`/submissions/${id}`, accessToken);
  const form = await load<FormDetail>(`/forms/${submission.formId}`, accessToken);
  const version = form.versions.find((v) => v.id === submission.formVersionId);
  const questions = (version?.schemaJson.questions ?? []) as Question[];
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
        <Link href={`/submissions?formId=${submission.formId}`}>&larr; Submissions: {submission.formTitle}</Link>
      </p>
      <h1>Submission</h1>
      <dl className="facts card">
        <dt>Form</dt>
        <dd>{`${submission.formTitle} (v${submission.version})`}</dd>
        <dt>Enumerator</dt>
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
