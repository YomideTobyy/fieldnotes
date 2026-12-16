import type { FormSummary, SubmissionPage, ProjectMember } from '@fieldnotes/shared';
import Link from 'next/link';
import { z } from 'zod';
import { FormTabs } from '../../../../../components/form-tabs';
import { CollectInAppNote } from '../../../../../components/collect-in-app-note';
import { load, requireProject } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';

const PAGE_SIZE = 25;

/**
 * Interviews, newest first, optionally for one form; "Next page" follows the
 * API's cursor. Research leads see everyone's; a field worker sees their own
 * (the API decides: this page just asks).
 */
export default async function SubmissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getT();
  const { projectId } = await params;
  const { user, accessToken, project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const lead = project.role === 'OWNER';
  const search = await searchParams;
  const formId = typeof search.formId === 'string' && z.uuid().safeParse(search.formId).success ? search.formId : undefined;
  const cursor = typeof search.cursor === 'string' ? search.cursor : undefined;

  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (formId) query.set('formId', formId);
  if (cursor) query.set('cursor', cursor);
  const [page, forms, members] = await Promise.all([
    load<SubmissionPage>(`${base}/submissions?${query}`, accessToken),
    // The form list (for the filter) and the team are for research leads only.
    lead ? load<FormSummary[]>(`${base}/forms`, accessToken) : Promise.resolve([] as FormSummary[]),
    lead ? load<ProjectMember[]>(`${base}/members`, accessToken) : Promise.resolve([] as ProjectMember[]),
  ]);
  const myPrefix = members.find((m) => m.userId === user.id)?.participantPrefix ?? null;
  const form = forms.find((f) => f.id === formId);
  const pageLink = (next: string | null) => {
    const q = new URLSearchParams();
    if (formId) q.set('formId', formId);
    if (next) q.set('cursor', next);
    return `${base}/submissions${q.size ? `?${q}` : ''}`;
  };

  return (
    <>
      {form && (
        <p>
          <Link href={`${base}/forms/${form.id}`}>&larr; {form.title}</Link>
        </p>
      )}
      <h1>{form ? t('submissions.submissionsTitle', { title: form.title }) : lead ? t('submissions.submissions') : t('submissions.mySubmissions')}</h1>
      {form && <FormTabs base={base} formId={form.id} current="submissions" />}
      {lead && !form && <CollectInAppNote base={base} myPrefix={myPrefix} />}
      {!lead && (
        <p className="muted">
          {t('submissions.youFieldWorkerThisProject')}
        </p>
      )}

      {lead && (
      <form method="get" className="toolbar">
        <label htmlFor="formId" className="inline">
          {t('submissions.form')}
        </label>
        <select id="formId" name="formId" defaultValue={formId ?? ''}>
          <option value="">{t('submissions.allForms')}</option>
          {forms.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
        <button className="button secondary" type="submit">
          {t('submissions.show')}
        </button>
      </form>
      )}

      {page.items.length === 0 ? (
        <p className="muted">{cursor ? t('submissions.noMoreSubmissions') : t('submissions.noSubmissionsYet')}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('submissions.collected')}</th>
                <th scope="col">{t('submissions.form2')}</th>
                <th scope="col">{t('submissions.version')}</th>
                <th scope="col">{t('submissions.fieldWorker')}</th>
                <th scope="col">
                  <span className="sr-only">{t('submissions.open')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((s) => (
                <tr key={s.id}>
                  <td>{t.when(s.collectedAt)}</td>
                  <td>{s.formTitle}</td>
                  <td>v{s.version}</td>
                  <td>{s.enumeratorName}</td>
                  <td>
                    <Link href={`${base}/submissions/${s.id}`}>{t('submissions.view')}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="toolbar">
        {cursor && <Link href={pageLink(null)}>{t('submissions.firstPage')}</Link>}
        {page.nextCursor && (
          <Link className="button secondary" href={pageLink(page.nextCursor)}>
            {t('submissions.nextPage')}
          </Link>
        )}
      </div>
    </>
  );
}
