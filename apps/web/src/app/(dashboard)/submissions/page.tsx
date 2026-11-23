import type { FormSummary, SubmissionPage } from '@fieldnotes/shared';
import Link from 'next/link';
import { z } from 'zod';
import { FormTabs } from '../../../components/form-tabs';
import { when } from '../../../lib/format';
import { load, requireAdmin } from '../../../lib/server';

const PAGE_SIZE = 25;

/** Interviews, newest first, optionally for one form; "Next page" follows the API's cursor. */
export default async function SubmissionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { accessToken } = await requireAdmin();
  const params = await searchParams;
  const formId = typeof params.formId === 'string' && z.uuid().safeParse(params.formId).success ? params.formId : undefined;
  const cursor = typeof params.cursor === 'string' ? params.cursor : undefined;

  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (formId) query.set('formId', formId);
  if (cursor) query.set('cursor', cursor);
  const [page, forms] = await Promise.all([
    load<SubmissionPage>(`/submissions?${query}`, accessToken),
    load<FormSummary[]>('/forms', accessToken),
  ]);
  const form = forms.find((f) => f.id === formId);
  const pageLink = (next: string | null) => {
    const q = new URLSearchParams();
    if (formId) q.set('formId', formId);
    if (next) q.set('cursor', next);
    return `/submissions${q.size ? `?${q}` : ''}`;
  };

  return (
    <>
      {form && (
        <p>
          <Link href={`/forms/${form.id}`}>&larr; {form.title}</Link>
        </p>
      )}
      <h1>{form ? `Submissions: ${form.title}` : 'Submissions'}</h1>
      {form && <FormTabs formId={form.id} current="submissions" />}

      <form method="get" className="toolbar">
        <label htmlFor="formId" className="inline">
          Form:
        </label>
        <select id="formId" name="formId" defaultValue={formId ?? ''}>
          <option value="">All forms</option>
          {forms.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
        <button className="button secondary" type="submit">
          Show
        </button>
      </form>

      {page.items.length === 0 ? (
        <p className="muted">{cursor ? 'No more submissions.' : 'No submissions yet.'}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Collected (UTC)</th>
                <th scope="col">Form</th>
                <th scope="col">Version</th>
                <th scope="col">Enumerator</th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((s) => (
                <tr key={s.id}>
                  <td>{when(s.collectedAt)}</td>
                  <td>{s.formTitle}</td>
                  <td>v{s.version}</td>
                  <td>{s.enumeratorName}</td>
                  <td>
                    <Link href={`/submissions/${s.id}`}>View</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="toolbar">
        {cursor && <Link href={pageLink(null)}>First page</Link>}
        {page.nextCursor && (
          <Link className="button secondary" href={pageLink(page.nextCursor)}>
            Next page
          </Link>
        )}
      </div>
    </>
  );
}
