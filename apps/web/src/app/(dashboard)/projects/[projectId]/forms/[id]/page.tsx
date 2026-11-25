import type { FormDetail, Question } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { loginPageUrl } from '../../../../../../lib/auth-flow';
import { typeLabel } from '../../../../../../lib/form-editing';
import { requireLead, services } from '../../../../../../lib/server';
import { FormTabs } from '../../../../../../components/form-tabs';
import { FormEditor } from './form-editor';
import { StartDraftButton } from './start-draft';

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export default async function FormPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const reply = await services().api.send('GET', `${base}/forms/${id}`, accessToken);
  if (reply.status === 401) redirect(loginPageUrl('expired'));
  if (reply.status === 404) notFound();
  const form = reply.body as FormDetail;

  const versions = [...form.versions].sort((a, b) => b.version - a.version);
  const draft = versions.find((v) => v.publishedAt === null);
  const latestPublished = versions.find((v) => v.publishedAt !== null);

  return (
    <>
      <p>
        <Link href={`${base}/forms`}>&larr; All forms</Link>
      </p>
      <h1>{form.title}</h1>
      {form.description && <p className="muted">{form.description}</p>}
      <FormTabs base={base} formId={form.id} current="questions" />

      <h2>Versions</h2>
      <div className="card">
        <table>
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Status</th>
              <th scope="col">Questions</th>
              <th scope="col">Published (UTC)</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id}>
                <td>v{v.version}</td>
                <td>
                  {v.publishedAt ? <span className="badge live">Published</span> : <span className="badge">Draft</span>}
                </td>
                <td>{v.schemaJson.questions.length}</td>
                <td>{v.publishedAt ? dateTime.format(new Date(v.publishedAt)) : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {draft ? (
        <>
          <h2>{`Draft v${draft.version}`}</h2>
          <p className="muted">
            Edit the questions, save, then publish. Once published, a version never changes: field workers download it,
            and later changes go into a new draft.
          </p>
          <FormEditor projectId={project.id} kind={form.kind} formId={form.id} version={draft.version} initial={draft.schemaJson} versions={form.versions} />
        </>
      ) : (
        <>
          {latestPublished && (
            <>
              <h2>{`Questions in v${latestPublished.version}`}</h2>
              <ol className="card question-list">
                {(latestPublished.schemaJson.questions as Question[]).map((q) => (
                  <li key={q.id}>
                    {q.label} <span className="muted">{`(${typeLabel(q.type)}${q.required ? ', required' : ''})`}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          <StartDraftButton projectId={project.id} formId={form.id} />
        </>
      )}
    </>
  );
}
