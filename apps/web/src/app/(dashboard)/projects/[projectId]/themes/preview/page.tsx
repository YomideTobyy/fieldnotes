import { stableIdSchema, type RedactionPreview, type ThemePreview } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../../../components/action-button';
import { requireLead, services } from '../../../../../../lib/server';
import { requestThemeAnalysisAction } from '../../forms/data-actions';

/** [one, many] */
const KIND_LABELS: Record<keyof RedactionPreview['redactions'], [string, string]> = {
  name: ['name', 'names'],
  phone: ['phone number', 'phone numbers'],
  email: ['email address', 'email addresses'],
  url: ['web link', 'web links'],
  idNumber: ['ID number', 'ID numbers'],
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/**
 * Before a Phase 7 theme analysis: what it would send, for the first few
 * interviews (one interview question) or participants (everything), as
 * collected and as sent. Loading this page sends nothing anywhere.
 */
export default async function ThemePreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { projectId } = await params;
  const { form, question } = await searchParams;
  const whole = form === undefined && question === undefined;
  if (!whole && (!z.uuid().safeParse(form).success || !stableIdSchema.safeParse(question).success)) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const reply = await services().api.send(
    'GET',
    whole ? `${base}/theme-preview?limit=3` : `${base}/forms/${form}/questions/${encodeURIComponent(question as string)}/theme-preview?limit=3`,
    accessToken,
  );
  const back = (
    <p>
      <Link href={`${base}/themes`}>&larr; AI themes</Link>
    </p>
  );
  if (reply.status !== 200) {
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
  const preview = reply.body as ThemePreview;
  const unit: [string, string] = whole ? ['participant or response', 'participants and responses'] : ['interview', 'interviews'];
  const removed = Object.entries(preview.redactions)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => plural(n, ...KIND_LABELS[kind as keyof RedactionPreview['redactions']]));

  return (
    <>
      {back}
      <h1>{whole ? 'Preview: everything in the project' : `Preview: ${preview.label}`}</h1>
      <p className="muted" data-testid="preview-summary">
        {`${plural(preview.documentsAvailable, ...unit)} with something to analyse. `}
        {preview.documentsSent < preview.documentsAvailable && `The most recent ${preview.documentsSent.toLocaleString('en')} would be sent. `}
        {`About ${preview.characters.toLocaleString('en')} characters in all.`}
      </p>
      {preview.documentsShortened > 0 && (
        <p className="notice info" data-testid="preview-shortened">
          {`Everything doesn't fit in one request, so ${plural(preview.documentsShortened, unit[0], unit[1])} would be shortened (each gets a fair share; the end of the longest transcripts is left out). Analysing one interview question at a time avoids this.`}
        </p>
      )}
      {removed.length > 0 && <p className="notice info">{`Removed before sending: ${removed.join(', ')}.`}</p>}

      {preview.samples.length === 0 ? (
        <p className="muted">
          {whole
            ? 'Nothing has been collected in this project yet.'
            : 'No interview has notes or a transcript for this question yet. Add transcripts on the participants’ pages.'}
        </p>
      ) : (
        <>
          <p className="muted">{`The first ${preview.samples.length}, as collected and as they would be sent (long ones cut short here):`}</p>
          <div className="card">
            <table className="preview">
              <thead>
                <tr>
                  <th scope="col">Participant</th>
                  <th scope="col">As collected</th>
                  <th scope="col">What would be sent</th>
                </tr>
              </thead>
              <tbody>
                {preview.samples.map((s, i) => (
                  <tr key={i}>
                    <td>{s.participantCode ?? 'Survey response'}</td>
                    <td className="pre-wrap">{s.original}</td>
                    <td className="pre-wrap" data-testid="redacted">
                      {s.redacted}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="toolbar">
            <ActionButton
              label="Run the analysis"
              busyLabel="Starting..."
              confirmText={`Send this material (${preview.characters.toLocaleString('en')} characters, personal details removed) to the AI service? Each analysis is one paid request.`}
              run={requestThemeAnalysisAction.bind(null, project.id, whole ? null : (form as string), whole ? null : (question as string))}
            />
          </div>
        </>
      )}
    </>
  );
}
