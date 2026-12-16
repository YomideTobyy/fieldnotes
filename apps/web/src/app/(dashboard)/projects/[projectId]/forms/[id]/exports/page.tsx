import type { ExportView, FormDetail } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../../../../components/action-button';
import { AutoRefresh } from '../../../../../../../components/auto-refresh';
import { FormTabs } from '../../../../../../../components/form-tabs';
import { StatusBadge } from '../../../../../../../components/status-badge';
import { bytes, inProgress } from '../../../../../../../lib/format';
import { load, requireLead } from '../../../../../../../lib/server';
import { requestExportAction } from '../../data-actions';
import { getT } from '../../../../../../../i18n/server';

export default async function ExportsPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const t = await getT();
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireLead(projectId);
  const base = `/projects/${project.id}`;
  const [form, exports] = await Promise.all([
    load<FormDetail>(`${base}/forms/${id}`, accessToken),
    load<ExportView[]>(`${base}/exports?formId=${id}&limit=20`, accessToken),
  ]);
  const busy = exports.some((e) => inProgress(e.status));
  const published = form.versions.some((v) => v.publishedAt !== null);

  return (
    <>
      <p>
        <Link href={`${base}/forms`}>{t('exports.allForms')}</Link>
      </p>
      <h1>{form.title}</h1>
      <FormTabs base={base} formId={form.id} current="exports" />
      <AutoRefresh active={busy} />

      <p className="muted">
        {t('exports.csvEverySubmissionThisForm')}
      </p>
      {published ? (
        <ActionButton
          label={t('exports.exportCsv')}
          busyLabel={t('exports.starting')}
          run={requestExportAction.bind(null, project.id, form.id)}
        />
      ) : (
        <p className="muted">{t('exports.publishFormFirstHasNo')}</p>
      )}

      <h2>{t('exports.recentExports')}</h2>
      {exports.length === 0 ? (
        <p className="muted">{t('exports.noneYet')}</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('exports.requested')}</th>
                <th scope="col">{t('exports.by')}</th>
                <th scope="col">{t('exports.status')}</th>
                <th scope="col">{t('exports.rows')}</th>
                <th scope="col">{t('exports.size')}</th>
                <th scope="col">{t('exports.availableUntil')}</th>
                <th scope="col">
                  <span className="sr-only">{t('exports.download')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {exports.map((e) => (
                <tr key={e.id} data-testid="export-row">
                  <td>{t.when(e.createdAt)}</td>
                  <td>{e.requestedBy.name}</td>
                  <td>
                    <StatusBadge status={e.status} />
                    {e.error && <div className="field-error">{e.error}</div>}
                  </td>
                  <td>{e.rowCount ?? '-'}</td>
                  <td>{bytes(e.byteSize)}</td>
                  <td>{e.status === 'SUCCEEDED' ? t.when(e.expiresAt) : '-'}</td>
                  <td>
                    {e.status === 'SUCCEEDED' && (
                      // A plain link to the web server, which streams the file from the API.
                      <a href={`${base}/exports/${e.id}/download`} download={e.fileName}>
                        {t('exports.download')}
                      </a>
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
