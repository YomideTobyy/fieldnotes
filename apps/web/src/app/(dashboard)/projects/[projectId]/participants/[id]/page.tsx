import type { InterviewView, ParticipantDetail } from '@fieldnotes/shared';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { load, requireProject } from '../../../../../../lib/server';
import { ContinuousRecording } from './continuous-recording';
import { TranscriptEditor } from './transcript-editor';
import { getT } from '../../../../../../i18n/server';

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** One participant: their consent, their surveys and every interview, question by question, with audio and notes. */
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
  const continuous = interview.recordings.length === 1 && interview.entries.some((entry) => entry.startMs !== null);
  const uploaded = continuous
    ? interview.recordings.some((recording) => recording.uploaded)
    : interview.entries.some((e) => e.recordings.some((r) => r.uploaded));
  return (
    <section className="card" data-testid="interview">
      <h4>{t('participants.interviewNumberGuidetitleVVersion', { number: interview.number, guideTitle: interview.guideTitle, version: interview.version })}</h4>
      <p className="muted">{t('participants.byInterviewernameStartedatMinutes', { interviewerName: interview.interviewer.name, startedAt: t.when(interview.startedAt), minutes })}</p>
      {uploaded && (
        <p>
          {/* A plain link: the web server streams the zip from the API. */}
          <a href={`${base}/interviews/${interview.id}/recordings.zip`} download={interview.zipFileName} data-testid="download-all">
            {t('participants.downloadAllRecordingsZip')}
          </a>
          <span className="muted">{` ${interview.zipFileName}`}</span>
        </p>
      )}
      {/* The interview on the left, its transcript beside it (stacked on narrow screens). */}
      <div className="interview-columns">
        <div className="interview-entries">
          {continuous && interview.recordings[0]!.uploaded && (
            <div className="entry">
              <ContinuousRecording
                src={`${base}/recordings/${interview.recordings[0]!.id}/audio`}
                label={t('participants.continuousInterviewRecordingDurationms', { durationMs: duration(interview.recordings[0]!.durationMs) })}
                chapters={interview.entries.flatMap((entry) =>
                  entry.startMs === null
                    ? []
                    : [{ key: entry.key, label: entry.chapterLabel, question: entry.question, startMs: entry.startMs }],
                )}
              />
              <p className="muted">
                <a
                  href={`${base}/recordings/${interview.recordings[0]!.id}/audio?download=${encodeURIComponent(interview.recordings[0]!.fileName)}`}
                  download={interview.recordings[0]!.fileName}
                  data-testid="download-recording"
                >
                  {t('participants.downloadFilename', { fileName: interview.recordings[0]!.fileName })}
                </a>
              </p>
            </div>
          )}
          {interview.entries.map((e) => (
            <div key={e.key} className={`entry${e.parentKey ? ' follow-up' : ''}`} data-testid="interview-entry">
              <p>
                <strong>{e.parentKey ? t('participants.followUpQuestion', { question: e.question }) : e.question}</strong>
              </p>
              {!continuous && e.recordings.map((r) =>
                r.uploaded ? (
                  <figure key={r.id}>
                    <audio controls preload="none" src={`${base}/recordings/${r.id}/audio`} aria-label={t('participants.recordingDurationms', { durationMs: duration(r.durationMs) })} />
                    <figcaption className="muted">
                      {`${duration(r.durationMs)} · `}
                      <a
                        href={`${base}/recordings/${r.id}/audio?download=${encodeURIComponent(r.fileName)}`}
                        download={r.fileName}
                        data-testid="download-recording"
                      >
                        {t('participants.downloadFilename', { fileName: r.fileName })}
                      </a>
                    </figcaption>
                  </figure>
                ) : (
                  <p key={r.id} className="muted">
                    {t('participants.recordingDurationmsNotUploadedFrom', { durationMs: duration(r.durationMs) })}
                  </p>
                ),
              )}
              {e.notes && <p className="notes">{e.notes}</p>}
            </div>
          ))}
        </div>
        <TranscriptEditor
          projectId={projectId}
          participantId={participantId}
          interviewId={interview.id}
          transcript={interview.transcript}
          downloadHref={`${base}/interviews/${interview.id}/transcript.txt`}
          fileName={interview.transcriptFileName}
        />
      </div>
    </section>
  );
}
