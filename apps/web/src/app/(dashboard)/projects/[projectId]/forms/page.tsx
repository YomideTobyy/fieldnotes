import { type FormSummary } from '@fieldnotes/shared';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import { requireLead, services } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';
import { FORM_KIND } from '../../../../../i18n/labels';

export default async function FormsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const t = await getT();
  const { projectId } = await params;
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const forms = await services().api.get<FormSummary[]>(`${base}/forms`, accessToken);
  if (!forms) redirect(loginPageUrl('expired'));

  return (
    <>
      <div className="page-head">
        <h1>{t('forms.forms')}</h1>
        <Link className="button" href={`${base}/forms/new`}>
          {t('forms.newForm')}
        </Link>
      </div>
      {forms.length === 0 ? (
        <p className="muted">{t('forms.noFormsYetCreateFirst')}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('forms.title')}</th>
                <th scope="col">{t('forms.kind')}</th>
                <th scope="col">{t('forms.latestVersion')}</th>
                <th scope="col">{t('forms.status')}</th>
              </tr>
            </thead>
            <tbody>
              {forms.map((form) => (
                <tr key={form.id}>
                  <td>
                    <Link href={`${base}/forms/${form.id}`}>{form.title}</Link>
                  </td>
                  <td>{t(FORM_KIND[form.kind])}</td>
                  <td>{form.latestVersion ? `v${form.latestVersion.version}` : '-'}</td>
                  <td>
                    {form.latestVersion?.isPublished ? (
                      <span className="badge live">{t('forms.published')}</span>
                    ) : (
                      <span className="badge">{t('forms.draft')}</span>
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
