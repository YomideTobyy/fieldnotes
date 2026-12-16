import { stableIdSchema, type ProjectAi, type ThemePreview } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AiBlockedNotice } from '../../../../../../components/project-ai';
import { ActionButton } from '../../../../../../components/action-button';
import { load, requireLead, services } from '../../../../../../lib/server';
import { requestThemeAnalysisAction } from '../../forms/data-actions';
import { getT } from '../../../../../../i18n/server';
import { removedText, UNIT } from '../../../../../../i18n/labels';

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
  const t = await getT();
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
      <Link href={`${base}/themes`}>{t('themes.aiThemes')}</Link>
    </p>
  );
  if (reply.status !== 200) {
    const message = (reply.body as { message?: string } | null)?.message ?? t('themes.previewFailedStatus', { status: reply.status });
    return (
      <>
        {back}
        <h1>{t('themes.preview')}</h1>
        <p className="notice error" role="alert">
          {message}
        </p>
      </>
    );
  }
  const preview = reply.body as ThemePreview;
  const ai = await load<ProjectAi>(`${base}/ai`, accessToken);
  const unit = (count: number) => t(UNIT[whole ? 'PROJECT' : 'INTERVIEW_QUESTION'], { count });
  const removed = removedText(preview.redactions, t);

  return (
    <>
      {back}
      <h1>{whole ? t('themes.previewEverythingProject') : t('themes.previewLabel', { label: preview.label })}</h1>
      <p className="muted" data-testid="preview-summary">
        {`${t('themes.documentsavailableSomethingAnalyse', { documentsAvailable: unit(preview.documentsAvailable) })} `}
        {preview.documentsSent < preview.documentsAvailable && `${t('themes.mostRecentValueWouldBe', { value: t.number(preview.documentsSent) })} `}
        {t('themes.aboutValueCharactersAll', { value: t.number(preview.characters) })}
      </p>
      {preview.documentsShortened > 0 && (
        <p className="notice info" data-testid="preview-shortened">
          {t('themes.everythingDoesnTFitOne', { documentsShortened: unit(preview.documentsShortened) })}
        </p>
      )}
      {removed !== '' && <p className="notice info">{t('themes.removedBeforeSendingValue', { value: removed })}</p>}

      {preview.samples.length === 0 ? (
        <p className="muted">
          {whole
            ? t('themes.nothingHasBeenCollectedThis')
            : t('themes.noInterviewHasNotesTranscript')}
        </p>
      ) : (
        <>
          <p className="muted">{t('themes.firstCountAsCollectedAs', { count: preview.samples.length })}</p>
          <div className="card">
            <table className="preview">
              <thead>
                <tr>
                  <th scope="col">{t('themes.participant')}</th>
                  <th scope="col">{t('themes.asCollected')}</th>
                  <th scope="col">{t('themes.whatWouldBeSent')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.samples.map((s, i) => (
                  <tr key={i}>
                    <td>{s.participantCode ?? t('themes.surveyResponse')}</td>
                    <td className="pre-wrap">{s.original}</td>
                    <td className="pre-wrap" data-testid="redacted">
                      {s.redacted}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AiBlockedNotice ai={ai} settingsPath={`${base}/settings#ai`} />
          <div className="toolbar">
            <ActionButton
              label={t('themes.runAnalysis')}
              busyLabel={t('themes.starting')}
              disabled={ai.block !== null}
              confirmText={t('themes.sendThisMaterialValueCharacters', { value: t.number(preview.characters), provider: ai.providerName })}
              run={requestThemeAnalysisAction.bind(null, project.id, whole ? null : (form as string), whole ? null : (question as string))}
            />
          </div>
        </>
      )}
    </>
  );
}
