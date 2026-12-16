import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import type { LocalRecording } from '../participants/recorded-interview-store';
import { partAt, partStarts } from '@fieldnotes/shared';

export interface Listening {
  playing: boolean;
  /** Where it is on the interview's one timeline, in milliseconds. */
  ms: number;
  totalMs: number;
  toggle(): void;
  seek(ms: number): void;
  stop(): void;
}

/**
 * Listening back to an interview: one timeline, also when the recording is
 * in several files (a very long interview, or one made by an older version).
 */
export function useListening(recordings: LocalRecording[]): Listening {
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [part, setPart] = useState<number | null>(null);
  const starts = partStarts(recordings.map((r) => r.durationMs));
  const totalMs = recordings.reduce((sum, r) => sum + r.durationMs, 0);
  const ms = part === null ? 0 : Math.min(totalMs, starts[part]! + status.currentTime * 1000);

  function open(index: number, atMs: number) {
    if (index !== part) {
      player.replace({ uri: recordings[index]!.uri });
      setPart(index);
    }
    void player.seekTo(atMs / 1000).finally(() => player.play());
  }

  // One part ended: on to the next.
  const onEnd = useRef<() => void>(() => undefined);
  onEnd.current = () => {
    if (part !== null && part + 1 < recordings.length) open(part + 1, 0);
  };
  useEffect(() => {
    if (status.didJustFinish) onEnd.current();
  }, [status.didJustFinish]);

  const seek = (to: number) => {
    const found = partAt(recordings.map((r) => r.durationMs), to);
    if (found) open(found.part, found.ms);
  };
  return {
    playing: status.playing,
    ms,
    totalMs,
    seek,
    toggle() {
      if (status.playing) player.pause();
      else if (part === null || ms >= totalMs - 250) seek(0);
      else player.play();
    },
    stop() {
      if (status.playing) player.pause();
    },
  };
}
