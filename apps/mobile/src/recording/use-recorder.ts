import { useAudioRecorder } from 'expo-audio';
import * as Crypto from 'expo-crypto';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { SqlDb } from '../db/sql';
import { audioFiles, keepRecording, KEEPS_PIECES, recordingOptions } from '../participants/audio-files';
import { uuidV7 } from '../participants/ids';
import { addRecording, captureStarted, captureStopped, listPieces, listRecordings } from '../participants/recorded-interview-store';
import { readHealth } from './health';
import { phoneAudio } from './phone-audio';
import { InterviewRecorder, type RecorderState, type RecorderStore } from './recorder';
import { saveRecording } from './save-recording';
import { warnings, type Warning } from './warnings';

const newId = () => uuidV7(Date.now(), Crypto.getRandomBytes(10));

const total = async (db: SqlDb, interviewId: string) => (await listRecordings(db, interviewId)).reduce((sum, r) => sum + r.durationMs, 0);

function recorderStore(db: SqlDb, interviewId: string, entryKey: string): RecorderStore {
  return {
    nextPiece: async () => Math.max(0, ...(await listPieces(db, interviewId)).map((p) => p.number)) + 1,
    started: (piece) => captureStarted(db, interviewId, piece),
    notStarted: () => captureStopped(db, interviewId),
    async save(last) {
      if (KEEPS_PIECES) return saveRecording(db, interviewId, audioFiles, newId);
      // A browser: each start and stop is a part of its own.
      if (last?.uri) {
        const kept = await keepRecording(last.uri);
        if (kept.byteSize > 0) await addRecording(db, { id: newId(), interviewId, entryKey, startMs: last.startMs, durationMs: last.durationMs, ...kept });
      }
      await captureStopped(db, interviewId);
      return total(db, interviewId);
    },
  };
}

export interface OpenedInterview {
  id: string;
  firstEntryKey: string;
  savedMs: number;
  cutOff: boolean;
}

/** The recorder of the interview on screen, and what it is doing. */
export function useRecorder(db: SqlDb, opened: OpenedInterview): { recorder: InterviewRecorder; state: RecorderState } {
  const device = useAudioRecorder(recordingOptions('interview'));
  const recorder = useMemo(
    () => new InterviewRecorder(opened.id, phoneAudio(device), recorderStore(db, opened.id, opened.firstEntryKey), opened),
    // One recorder per interview: later values of `opened` change nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, device, opened.id],
  );
  const state = useSyncExternalStore(recorder.subscribe, recorder.snapshot, recorder.snapshot);

  const live = state.phase === 'recording' || state.phase === 'paused';
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => recorder.check(), 500);
    const subscription = AppState.addEventListener('change', (next) => next === 'active' && recorder.check());
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [live, recorder]);

  return { recorder, state };
}

/** Storage and battery warnings, looked at now and every half minute. */
export function useWarnings(active: boolean, recordedMs: number): Warning[] {
  const [health, setHealth] = useState<Awaited<ReturnType<typeof readHealth>> | null>(null);
  useEffect(() => {
    if (!active) return;
    let gone = false;
    const look = () => void readHealth().then((next) => !gone && setHealth(next));
    look();
    const timer = setInterval(look, 30_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [active]);
  return active && health ? warnings(health, recordedMs) : [];
}
