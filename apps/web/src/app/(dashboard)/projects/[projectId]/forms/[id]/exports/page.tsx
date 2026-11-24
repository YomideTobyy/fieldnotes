import type { ExportView, FormDetail } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../../../../components/action-button';
import { AutoRefresh } from '../../../../../../../components/auto-refresh';
import { FormTabs } from '../../../../../../../components/form-tabs';
import { StatusBadge } from '../../../../../../../components/status-badge';
import { bytes, inProgress, when } from '../../../../../../../lib/format';
import { load, requireLead } from '../../../../../../../lib/server';
import { requestExportAction } from '../../data-actions';

export default async function ExportsPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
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
        <Link href={`${base}/forms`}>&larr; All forms</Link>
      </p>
      <h1>{form.title}</h1>
      <FormTabs base={base} formId={form.id} current="exports" />
      <AutoRefresh active={busy} />

      <p className="muted">
        A CSV of every submission of this form, built in the background. Files hold personal data and are deleted
        after 7 days.
      </p>
      {published ? (
        <ActionButton
          label="Export CSV"
          busyLabel="Starting..."
          run={requestExportAction.bind(null, project.id, form.id)}
        />
      ) : (
        <p className="muted">Publish the form first: it has no submissions yet.</p>
      )}

      <h2>Recent exports</h2>
      {exports.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="card">
          <table>
            <thead>
              <tr>
                <th scope="col">Requested (UTC)</th>
                <th scope="col">By</th>
                <th scope="col">Status</th>
                <th scope="col">Rows</th>
                <th scope="col">Size</th>
                <th scope="col">Available until</th>
                <th scope="col">
                  <span className="sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {exports.map((e) => (
                <tr key={e.id} data-testid="export-row">
                  <td>{when(e.createdAt)}</td>
                  <td>{e.requestedBy.name}</td>
                  <td>
                    <StatusBadge status={e.status} />
                    {e.error && <div className="field-error">{e.error}</div>}
                  </td>
                  <td>{e.rowCount ?? '-'}</td>
                  <td>{bytes(e.byteSize)}</td>
                  <td>{e.status === 'SUCCEEDED' ? when(e.expiresAt) : '-'}</td>
                  <td>
                    {e.status === 'SUCCEEDED' && (
                      // A plain link to the web server, which streams the file from the API.
                      <a href={`${base}/exports/${e.id}/download`} download={e.fileName}>
                        Download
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
