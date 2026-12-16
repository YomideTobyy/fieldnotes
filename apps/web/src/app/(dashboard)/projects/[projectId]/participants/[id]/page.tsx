import type { InterviewView, ParticipantDetail } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { load, requireProject } from '../../../../../../lib/server';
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
            <li key={s.id} data-testid="participant-survey">
              <Link href={`${base}/submissions/${s.id}`}>{`${s.formTitle} (v${s.version})`}</Link>
              <span className="muted">{` ${t('participants.byEnumeratornameCollectedat', { enumeratorName: s.enumeratorName, collectedAt: t.when(s.collectedAt) })}`}</span>
            </li>
          ))}
        </ul>
      )}

      <h3>{t('participants.interviews')}</h3>
      {p.interviews.length === 0 ? <p className="muted">{t('participants.noInterviewYet')}</p> : p.interviews.map((i) => <Interview key={i.id} base={base} projectId={project.id} participantId={p.id} interview={i} />)}
    </>
  );
}

async function Interview({
  base,
  projectId,
  participantId,
  interview,
}: {
  base: string;
  projectId: string;
  participantId: string;
  interview: InterviewView;
}) {
  const t = await getT();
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
      <h4>{t('participants.interviewNumberGuidetitleVVersion', { number: interview.number, guideTitle: interview.guideTitle, version: interview.version })}</h4>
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
