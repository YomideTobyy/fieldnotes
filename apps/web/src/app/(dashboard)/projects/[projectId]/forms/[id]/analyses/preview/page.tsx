import { stableIdSchema, type FormDetail, type RedactionPreview } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../../../../../components/action-button';
import { services, requireLead, load } from '../../../../../../../../lib/server';
import { requestAnalysisAction } from '../../../data-actions';

/** [one, many] */
const KIND_LABELS: Record<keyof RedactionPreview['redactions'], [string, string]> = {
  name: ['name', 'names'],
  phone: ['phone number', 'phone numbers'],
  email: ['email address', 'email addresses'],
  url: ['web link', 'web links'],
  idNumber: ['ID number', 'ID numbers'],
};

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
  const { projectId, id } = await params;
  const { question } = await searchParams;
  if (!z.uuid().safeParse(id).success || !stableIdSchema.safeParse(question).success) notFound();
  const questionId = question as string;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const form = await load<FormDetail>(`${base}/forms/${id}`, accessToken);
  const reply = await services().api.send(
    'GET',
    `${base}/forms/${id}/questions/${encodeURIComponent(questionId)}/redaction-preview?limit=10`,
    accessToken,
  );
  const back = (
    <p>
      <Link href={`${base}/forms/${id}/analyses`}>&larr; AI themes: {form.title}</Link>
    </p>
  );
  if (reply.status !== 200) {
    // E.g. a personal question, or one that is not text: the API says why.
    const message = (reply.body as { message?: string } | null)?.message ?? `The preview failed (${reply.status}).`;
    return (
      <>
        {back}
        <h1>Preview</h1>
        <p className="notice error" role="alert">
          {message}
        </p>
      </>
    );
  }
  const preview = reply.body as RedactionPreview;
  const removed = Object.entries(preview.redactions)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} ${KIND_LABELS[kind as keyof RedactionPreview['redactions']][n === 1 ? 0 : 1]}`);

  return (
    <>
      {back}
      <h1>{`Preview: ${preview.questionLabel}`}</h1>
      <p className="muted">
        {`${preview.answersAvailable} ${preview.answersAvailable === 1 ? 'answer' : 'answers'} in total. `}
        An analysis sends the most recent answers (up to 1,000) to the AI service set up on the server, after removing
        names, phone numbers, email addresses, links and ID numbers. Below: the {preview.samples.length} most recent,
        before and after. Names that appear nowhere else in the data cannot be recognised, so check the right-hand
        column.
      </p>
      {removed.length > 0 && <p className="notice info">{`Removed in these answers: ${removed.join(', ')}.`}</p>}

      {preview.samples.length === 0 ? (
        <p className="muted">No answers yet, so there is nothing to analyse.</p>
      ) : (
        <>
          <div className="card">
            <table className="preview">
              <thead>
                <tr>
                  <th scope="col">Answer as collected</th>
                  <th scope="col">What would be sent</th>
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
          <div className="toolbar">
            <ActionButton
              label="Run the analysis"
              busyLabel="Starting..."
              confirmText="Send these answers, with personal details removed, to the AI service? Each analysis is one paid request."
              run={requestAnalysisAction.bind(null, project.id, id, questionId)}
            />
          </div>
        </>
      )}
    </>
  );
}
