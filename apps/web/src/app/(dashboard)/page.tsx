import type { FormSummary } from '@fieldnotes/shared';
import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../lib/auth-flow';
import { requireAdmin, services } from '../../lib/server';

/** Home: who is signed in, and the forms (proves the whole chain works). */
export default async function HomePage() {
  const { user, accessToken } = await requireAdmin();
  const forms = await services().api.get<FormSummary[]>('/forms', accessToken);
  if (!forms) redirect(loginPageUrl('expired'));

  return (
    <>
      <h1>{`Welcome, ${user.name}`}</h1>
      <p className="muted">{`Signed in as ${user.email} (${user.role.toLowerCase()}).`}</p>

      <h2>Forms</h2>
      {forms.length === 0 ? (
        <p className="muted">No forms yet. The form builder arrives in the next phase.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Latest version</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {forms.map((form) => (
                <tr key={form.id}>
                  <td>{form.title}</td>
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
