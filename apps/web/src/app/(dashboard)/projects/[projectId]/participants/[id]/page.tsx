import type { InterviewView, ParticipantDetail, VoidedItem } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ActionButton } from '../../../../../../components/action-button';
import { ItemActions } from '../../../../../../components/item-actions';
import { load, requireProject } from '../../../../../../lib/server';
import { restoreAction } from '../../removal-actions';
import { InterviewPlayer } from './interview-player';
import { TranscriptEditor } from './transcript-editor';
import { getT } from '../../../../../../i18n/server';

/** One participant: their consent, their surveys and every interview: its recording, questions, notes and transcript. */
export default async function ParticipantPage({ params }: { params: Promise<{ projectId: string; id: string }> }) {
  const t = await getT();
  const { projectId, id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { accessToken, project } = await requireProject(projectId);
  const base = `/projects/${project.id}`;
  const p = await load<ParticipantDetail>(`${base}/participants/${id}`, accessToken);
  // Research leads may void or erase what was collected (the API checks again).
  const lead = project.role === 'OWNER';
  const code = { value: p.code, isParticipant: true };

  return (
    <>
      <p>
        <Link href={`${base}/participants`}>{t('participants.participants2')}</Link>
      </p>
      <h2 data-testid="participant-code">{p.code}</h2>
      <dl className="facts card">
        <dt>{t('participants.addedBy')}</dt>
        <dd>{p.createdBy.name}</dd>
        <dt>{t('participants.consentGiven')}</dt>
        <dd>{p.consentDate}</dd>
        <dt>{t('participants.audioRecording')}</dt>
        <dd>{p.recordingConsent ? t('participants.agreed') : t('participants.notAgreedInterviewsHaveNotes')}</dd>
        {p.consentNote && (
          <>
            <dt>{t('participants.howConsentWasGiven')}</dt>
            <dd>{p.consentNote}</dd>
          </>
        )}
      </dl>

      <h3>{t('participants.surveys')}</h3>
      {p.surveys.length === 0 ? (
        <p className="muted">{t('participants.noSurveyYet')}</p>
      ) : (
        <ul>
          {p.surveys.map((s) => (
            <li key={s.id} data-testid="participant-survey" className="item-row">
              <span>
                <Link href={`${base}/submissions/${s.id}`}>{`${s.formTitle} (v${s.version})`}</Link>
                <span className="muted">{` ${t('participants.byEnumeratornameCollectedat', { enumeratorName: s.enumeratorName, collectedAt: t.when(s.collectedAt) })}`}</span>
              </span>
              {lead && <ItemActions projectId={project.id} kind="SURVEY" id={s.id} name={`${s.formTitle} (v${s.version})`} code={code} />}
            </li>
          ))}
        </ul>
      )}

      <h3>{t('participants.interviews')}</h3>
      {p.interviews.length === 0 ? (
        <p className="muted">{t('participants.noInterviewYet')}</p>
      ) : (
        p.interviews.map((i) => <Interview key={i.id} base={base} projectId={project.id} participantId={p.id} interview={i} lead={lead} code={p.code} />)
      )}

      {lead && p.voided.length > 0 && <Voided projectId={project.id} items={p.voided} />}
    </>
  );
}

async function Interview({
  base,
  projectId,
  participantId,
  interview,
  lead,
  code,
}: {
  base: string;
  projectId: string;
  participantId: string;
  interview: InterviewView;
  lead: boolean;
  code: string;
}) {
  const t = await getT();
  const name = t('participants.interviewNumberGuidetitleVVersion', { number: interview.number, guideTitle: interview.guideTitle, version: interview.version });
  const minutes = Math.round((Date.parse(interview.endedAt) - Date.parse(interview.startedAt)) / 60_000);
  const uploaded = interview.recordings.filter((r) => r.uploaded);
  const audio = (id: string) => `${base}/recordings/${id}/audio`;
  // One download for the whole interview: the file itself, or a zip when there are several.
  const only = interview.recordings.length === 1 ? uploaded[0] : undefined;
  const download = only
    ? { href: `${audio(only.id)}?download=${encodeURIComponent(only.fileName)}`, fileName: only.fileName }
    : uploaded.length > 0
      ? { href: `${base}/interviews/${interview.id}/recordings.zip`, fileName: interview.zipFileName }
      : null;
  return (
    <section className="card" data-testid="interview">
      <div className="item-row">
        <h4>{name}</h4>
        {lead && <ItemActions projectId={projectId} kind="INTERVIEW" id={interview.id} name={name} code={{ value: code, isParticipant: true }} />}
      </div>
      <p className="muted">{t('participants.byInterviewernameStartedatMinutes', { interviewerName: interview.interviewer.name, startedAt: t.when(interview.startedAt), minutes })}</p>
      <InterviewPlayer
        parts={interview.recordings.map((r) => ({ id: r.id, src: audio(r.id), fileName: r.fileName, durationMs: r.durationMs, uploaded: r.uploaded }))}
        questions={interview.entries.map((e) => ({
          key: e.key,
          label: e.chapterLabel,
          question: e.question,
          followUp: e.parentKey !== null,
          notes: e.notes,
          startMs: e.startMs,
        }))}
        download={download}
      >
        <TranscriptEditor
          projectId={projectId}
          participantId={participantId}
          interviewId={interview.id}
          transcript={interview.transcript}
          downloadHref={`${base}/interviews/${interview.id}/transcript.txt`}
          fileName={interview.transcriptFileName}
        />
      </InterviewPlayer>
    </section>
  );
}

/** Phase 11b: what research leads voided here, closed until opened: what, who, when, why, and Restore. */
async function Voided({ projectId, items }: { projectId: string; items: VoidedItem[] }) {
  const t = await getT();
  return (
    <details className="card" data-testid="voided">
      <summary>{t('removal.voidedCount', { count: items.length })}</summary>
      <p className="muted">{t('removal.voidedExplain')}</p>
      <ul className="voided-list">
        {items.map((item) => (
          <li key={item.id} data-testid="voided-item" className="item-row">
            <span>
              <strong>{item.kind === 'SURVEY' ? t('removal.surveyTitle', { title: item.title }) : t('removal.interviewTitle', { title: item.title })}</strong>
              <span className="muted">{` ${t('removal.collectedAt', { when: t.when(item.collectedAt) })}`}</span>
              <br />
              {t('removal.voidedByWhen', { name: item.voidedBy.name, when: t.when(item.voidedAt) })}
              <br />
              <q>{item.reason}</q>
            </span>
            <ActionButton label={t('removal.restore')} busyLabel={t('removal.restoring')} secondary run={restoreAction.bind(null, projectId, item.kind, item.id)} />
          </li>
        ))}
      </ul>
    </details>
  );
}
