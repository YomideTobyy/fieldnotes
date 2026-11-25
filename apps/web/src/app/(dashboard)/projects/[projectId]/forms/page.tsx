import { FORM_KIND_LABELS, type FormSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import { requireLead, services } from '../../../../../lib/server';

export default async function FormsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const forms = await services().api.get<FormSummary[]>(`${base}/forms`, accessToken);
  if (!forms) redirect(loginPageUrl('expired'));

  return (
    <>
      <div className="page-head">
        <h1>Forms</h1>
        <Link className="button" href={`${base}/forms/new`}>
          New form
        </Link>
      </div>
      {forms.length === 0 ? (
        <p className="muted">No forms yet. Create the first one.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Kind</th>
                <th scope="col">Latest version</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {forms.map((form) => (
                <tr key={form.id}>
                  <td>
                    <Link href={`${base}/forms/${form.id}`}>{form.title}</Link>
                  </td>
                  <td>{FORM_KIND_LABELS[form.kind]}</td>
                  <td>{form.latestVersion ? `v${form.latestVersion.version}` : '-'}</td>
                  <td>
                    {form.latestVersion?.isPublished ? (
                      <span className="badge live">Published</span>
                    ) : (
                      <span className="badge">Draft</span>
                    )}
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
