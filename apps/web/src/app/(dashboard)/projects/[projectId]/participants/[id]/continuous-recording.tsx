'use client';

import { useRef } from 'react';
import { useT } from '../../../../../../i18n/client';

export interface RecordingChapter {
  key: string;
  label: string;
  question: string;
  startMs: number;
}

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** One player for an interview, with chapter buttons that seek into its audio. */
export function ContinuousRecording({ src, label, chapters }: { src: string; label: string; chapters: RecordingChapter[] }) {
  const t = useT();
  const player = useRef<HTMLAudioElement>(null);
  return (
    <section className="continuous-recording" aria-label={t('participants.interviewRecording')}>
      <audio ref={player} controls preload="metadata" src={src} aria-label={label} data-testid="continuous-audio" />
      {chapters.length > 0 && (
        <ol aria-label={t('participants.recordingChapters')} data-testid="recording-chapters">
          {chapters.map((chapter) => (
            <li key={chapter.key}>
              <button
                type="button"
                className="chapter-button"
                onClick={() => {
                  if (player.current) {
                    player.current.currentTime = chapter.startMs / 1000;
                    void player.current.play();
                  }
                }}
              >
                {`${chapter.label} ${chapter.question} ${clock(chapter.startMs)}`}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
