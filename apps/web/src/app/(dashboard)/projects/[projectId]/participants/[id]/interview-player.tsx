'use client';

import { clock, partAt, partStarts } from '@fieldnotes/shared';
import { useRef, useState, type ReactNode } from 'react';
import { useT } from '../../../../../../i18n/client';

/** One file of the interview's recording, in order. Normally there is one. */
export interface PlayerPart {
  id: string;
  src: string;
  fileName: string;
  durationMs: number;
  /** false until the phone has sent it. */
  uploaded: boolean;
}

export interface PlayerQuestion {
  key: string;
  /** "Q2", or "Q2-followup-1" */
  label: string;
  question: string;
  followUp: boolean;
  notes: string;
  /** Where it begins in the whole interview, or null: not known. */
  startMs: number | null;
}

/**
 * An interview: ONE player, the questions beside it, the transcript (children)
 * under the player. Clicking a question moves the player to where it was asked.
 * A recording in several files plays as one: the next file starts by itself,
 * and a question finds the file it is in.
 */
export function InterviewPlayer({
  parts,
  questions,
  download,
  children,
}: {
  parts: PlayerPart[];
  questions: PlayerQuestion[];
  download: { href: string; fileName: string } | null;
  children: ReactNode;
}) {
  const t = useT();
  const player = useRef<HTMLAudioElement>(null);
  /** Where to go once the file that was just chosen has loaded. */
  const wanted = useRef<number | null>(null);
  const [part, setPart] = useState(() => Math.max(0, parts.findIndex((p) => p.uploaded)));
  /** Where we are in the whole interview; null until someone presses play. */
  const [at, setAt] = useState<number | null>(null);

  const durations = parts.map((p) => p.durationMs);
  const starts = partStarts(durations);
  const total = durations.reduce((sum, ms) => sum + ms, 0);
  const playable = parts.some((p) => p.uploaded);

  const open = (index: number, ms: number) => {
    const audio = player.current;
    if (!audio || !parts[index]?.uploaded) return;
    setAt(starts[index]! + ms);
    if (index === part) {
      audio.currentTime = ms / 1000;
      void audio.play().catch(() => undefined);
    } else {
      wanted.current = ms;
      setPart(index);
    }
  };

  // The question being answered now: the last one that began before this moment.
  let current: PlayerQuestion | null = null;
  if (at !== null) {
    for (const q of questions) if (q.startMs !== null && q.startMs <= at && q.startMs >= (current?.startMs ?? 0)) current = q;
  }

  return (
    <div className="interview-columns">
      <div className="interview-main">
        <section className="interview-player" aria-label={t('participants.interviewRecording')}>
          {playable && (
            <audio
              ref={player}
              controls
              preload="metadata"
              src={parts[part]!.src}
              aria-label={t('participants.interviewRecording')}
              data-testid="interview-audio"
              onLoadedMetadata={() => {
                if (wanted.current === null || !player.current) return;
                player.current.currentTime = wanted.current / 1000;
                wanted.current = null;
                void player.current.play().catch(() => undefined);
              }}
              onPlay={() => setAt(starts[part]! + (player.current?.currentTime ?? 0) * 1000)}
              onTimeUpdate={() => {
                // (Not the 0:00 a file reports while it is still loading.)
                if (at !== null && wanted.current === null) setAt(starts[part]! + (player.current?.currentTime ?? 0) * 1000);
              }}
              onEnded={() => {
                const next = parts.findIndex((p, index) => index > part && p.uploaded);
                if (next !== -1) open(next, 0);
              }}
            />
          )}
          {parts.length === 0 && <p className="muted">{t('participants.notesOnly')}</p>}
          {parts.length === 1 && !playable && (
            <p className="muted" data-testid="not-uploaded">
              {t('participants.recordingNotUploaded', { duration: clock(total) })}
            </p>
          )}
          {parts.length > 1 && (
            <>
              <ol className="parts" aria-label={t('participants.parts')} data-testid="recording-parts">
                {parts.map((p, index) => (
                  <li key={p.id}>
                    <button type="button" className="part" disabled={!p.uploaded} aria-pressed={index === part && playable} onClick={() => open(index, 0)}>
                      {t('participants.partFrom', { number: index + 1, from: clock(starts[index]!) })}
                    </button>
                    {!p.uploaded && <span className="muted">{` ${t('participants.notUploadedYet')}`}</span>}
                  </li>
                ))}
              </ol>
              {playable && (
                <p className="muted" data-testid="interview-position">
                  {t('participants.positionInInterview', { at: clock(at ?? 0), total: clock(total) })}
                </p>
              )}
            </>
          )}
          {download && (
            <p className="download">
              {/* A plain link: the web server streams the file from the API. */}
              <a href={download.href} download={download.fileName} data-testid="download-audio">
                {parts.length > 1 ? t('participants.downloadParts', { count: parts.filter((p) => p.uploaded).length }) : t('participants.downloadRecording')}
              </a>
              <span className="muted">{` ${download.fileName}`}</span>
            </p>
          )}
        </section>
        {children}
      </div>
      <section className="interview-questions" aria-label={t('participants.questions')}>
        <h5>{t('participants.questions')}</h5>
        {playable && (
          <p className="muted">{questions.some((q) => q.startMs !== null) ? t('participants.clickToHear') : t('participants.noQuestionTimes')}</p>
        )}
        <ol data-testid="interview-questions">
          {questions.map((q) => {
            const target = q.startMs === null ? null : partAt(durations, q.startMs);
            const text = (
              <>
                {q.startMs !== null && <span className="question-time">{clock(q.startMs)}</span>}
                <span>{q.followUp ? t('participants.followUpQuestion', { question: q.question }) : `${q.label} ${q.question}`}</span>
              </>
            );
            return (
              <li
                key={q.key}
                className={`question${q.followUp ? ' follow-up' : ''}`}
                data-testid="interview-entry"
                aria-current={q === current ? 'true' : undefined}
              >
                {target && parts[target.part]!.uploaded ? (
                  <button type="button" className="question-jump" onClick={() => open(target.part, target.ms)}>
                    {text}
                  </button>
                ) : (
                  <p className="question-jump">{text}</p>
                )}
                {q.notes && <p className="notes">{q.notes}</p>}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
