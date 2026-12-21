import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineError, type ApiClient } from '../api/client';
import { useSession, useSessionState } from '../auth/session-context';
import type { SqlDb } from '../db/sql';
import { useDb } from '../forms/forms-context';
import { audioFilesOlderThan, deleteRecordingFile } from '../participants/audio-files';
import { queuedParticipants, rememberServerParticipants } from '../participants/participant-store';
import { forgetOldRecorded, forgetPieces, interruptedInterviews, namedFiles, recordedSummary, retryFailedRecordings } from '../participants/recorded-interview-store';
import { forgetRemoved } from '../participants/removed';
import { uploadParticipants, uploadRecordedInterviews, uploadRecordingFiles } from '../participants/upload-fieldwork';
import { forgetOldSent, summary, type InterviewSummary } from './interview-store';
import { uploadQueued } from './upload';
import { t } from '../i18n';

// The surveys, participants and recorded interviews on this phone, and
// sending them. Sending happens by itself: after something is finished, when
// the app comes back to the screen, and every few minutes while anything is
// waiting. "Send now" does it at once. The order: participants (everything
// else names one), surveys, recorded interviews, then their audio files.

export type SendStatus =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'done'; sent: number; rejected: number }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

/** Phase 6 work waiting on this phone. */
export interface FieldworkSummary {
  participantsWaiting: number;
  /** Recorded interviews started, not finished. */
  inProgress: number;
  /** Recorded interviews finished, not sent. */
  waiting: number;
  /** Audio files still to upload. */
  audioWaiting: number;
  /** Audio files the server did not take, or that are gone from the phone. */
  audioFailed: number;
  /** Recorded interviews the server refused. */
  rejected: number;
  /** Interviews whose recording was cut off (the app or phone stopped): what was recorded is still here. */
  interrupted: { id: string; guideTitle: string; participantCode: string | null }[];
}

interface InterviewsState extends InterviewSummary {
  fieldwork: FieldworkSummary;
  sendStatus: SendStatus;
  /** The form title of the interview just finished (for a note on the home screen), or null. */
  lastFinished: string | null;
  setLastFinished(title: string | null): void;
  /** Re-reads the lists from the phone's database. */
  reload(): Promise<void>;
  /** Sends every finished interview now (one run at a time). */
  sendNow(): Promise<void>;
  /** The same, asked for by the person: files that failed before are tried once more. */
  sendAgain(): Promise<void>;
}

const EMPTY: InterviewSummary = { drafts: [], rejected: [], queued: 0, sent: 0, otherAccounts: 0 };
const NO_FIELDWORK: FieldworkSummary = { participantsWaiting: 0, inProgress: 0, waiting: 0, audioWaiting: 0, audioFailed: 0, rejected: 0, interrupted: [] };
const RETRY_MS = 3 * 60_000;
/** Younger files may be on their way into the database. */
const ORPHAN_MS = 60 * 60_000;

/** Deletes sound that is no longer needed: after finishing, and what a deletion cut short left behind. */
async function tidyAudio(db: SqlDb): Promise<void> {
  for (const uri of await forgetPieces(db)) deleteRecordingFile(uri);
  const files = audioFilesOlderThan(ORPHAN_MS);
  if (files.length === 0) return;
  const named = await namedFiles(db);
  for (const file of files) if (!named.has(file.name)) deleteRecordingFile(file.uri);
}

const InterviewsContext = createContext<InterviewsState | null>(null);

export function InterviewsProvider({ children }: { children: ReactNode }) {
  const db = useDb();
  const session = useSession();
  const state = useSessionState();
  const userId = state.status === 'signed_in' ? state.user.id : null;
  const serverUrl = state.status === 'signed_in' ? state.serverUrl : null;
  const [lists, setLists] = useState<InterviewSummary>(EMPTY);
  const [fieldwork, setFieldwork] = useState<FieldworkSummary>(NO_FIELDWORK);
  const [sendStatus, setSendStatus] = useState<SendStatus>({ kind: 'idle' });
  const [lastFinished, setLastFinished] = useState<string | null>(null);
  const sending = useRef<{ run: Promise<void>; stop: AbortController } | null>(null);
  /** Audio files that did not get through before: they wait for the others. */
  const late = useRef(new Set<string>());

  const reload = useCallback(async () => {
    setLists(userId ? await summary(db, userId) : EMPTY);
    setFieldwork(
      userId
        ? {
            participantsWaiting: (await queuedParticipants(db, userId)).length,
            interrupted: await interruptedInterviews(db, userId),
            ...(await recordedSummary(db, userId)),
          }
        : NO_FIELDWORK,
    );
  }, [db, userId]);

  const sendNow = useCallback((): Promise<void> => {
    if (!userId) return Promise.resolve();
    // Single-flight: a second request while sending waits for the same run.
    if (sending.current) return sending.current.run;
    const stop = new AbortController();
    // Signed out, or another account signed in meanwhile: it is not ours to show.
    const status = (next: SendStatus) => !stop.signal.aborted && setSendStatus(next);
    // Only ever with this account's own sign-in.
    const mine = <T,>(call: (api: ApiClient, token: string) => Promise<T | null>) =>
      stop.signal.aborted ? Promise.resolve(null) : session.authorized(call, userId);
    const run = (async () => {
      status({ kind: 'sending' });
      try {
        await tidyAudio(db).catch(() => undefined);
        const total = { sent: 0, rejected: 0 };
        const add = (r: { sent: number; rejected: number; sessionEnded: boolean }) => {
          total.sent += r.sent;
          total.rejected += r.rejected;
          return r.sessionEnded;
        };
        const recorded = async () => {
          const result = await uploadRecordedInterviews(db, userId, (items) => mine((api, token) => api.sendInterviews(token, items)));
          for (const uri of result.dropFiles ?? []) deleteRecordingFile(uri);
          return result;
        };
        const ended =
          add(await uploadParticipants(db, userId, (items) => mine((api, token) => api.sendParticipants(token, items)))) ||
          add(await uploadQueued(db, userId, (items) => mine((api, token) => api.submit(token, items)))) ||
          add(await recorded()) ||
          add(
            await uploadRecordingFiles(
              db,
              userId,
              (recording) => mine((api, token) => api.uploadRecording(token, recording, stop.signal)),
              late.current,
            ),
          );
        // Phase 11b: sent work a research lead voided or erased leaves this phone.
        if (!ended) {
          const removed = await mine((api, token) => api.removedItems(token));
          if (removed) for (const uri of (await forgetRemoved(db, userId, removed)).uris) deleteRecordingFile(uri);
        }
        status(
          ended
            ? { kind: 'error', message: t('survey.yourSessionHasEndedSign') }
            : { kind: 'done', sent: total.sent, rejected: total.rejected },
        );
      } catch (error) {
        status(error instanceof OfflineError ? { kind: 'offline' } : { kind: 'error', message: (error as Error).message });
      } finally {
        if (!stop.signal.aborted) {
          sending.current = null;
          await reload();
        }
      }
    })();
    sending.current = { run, stop };
    return run;
  }, [db, userId, session, reload]);

  const sendAgain = useCallback(async () => {
    if (userId) await retryFailedRecordings(db, userId);
    await sendNow();
  }, [db, userId, sendNow]);

  // Signed out, or another account: what is being sent stops there.
  useEffect(
    () => () => {
      sending.current?.stop.abort();
      sending.current = null;
    },
    [userId, serverUrl],
  );

  // Signed in (or another account): load the lists, tidy up, send what's waiting.
  useEffect(() => {
    setSendStatus({ kind: 'idle' });
    setLastFinished(null);
    if (!userId) {
      setLists(EMPTY);
      return;
    }
    void (async () => {
      await forgetOldSent(db).catch(() => 0);
      for (const uri of await forgetOldRecorded(db).catch(() => [] as string[])) deleteRecordingFile(uri);
      // Participants this account added before (e.g. on a phone that was reset),
      // so their codes aren't given out again. Offline: next time.
      if (serverUrl) {
        try {
          const known = await session.authorized((api, token) => api.myParticipants(token), userId);
          if (known) await rememberServerParticipants(db, serverUrl, userId, known);
        } catch {
          // Offline or the server is busy: the phone's own list still works.
        }
      }
      await reload();
      await sendNow();
    })();
  }, [db, userId, serverUrl, session, reload, sendNow]);

  // Back on screen: try again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void sendNow();
    });
    return () => subscription.remove();
  }, [sendNow]);

  // Anything waiting: keep trying every few minutes while the app is open.
  const waiting = lists.queued + fieldwork.participantsWaiting + fieldwork.waiting + fieldwork.audioWaiting;
  useEffect(() => {
    if (waiting === 0) return;
    const timer = setInterval(() => void sendNow(), RETRY_MS);
    return () => clearInterval(timer);
  }, [waiting, sendNow]);

  const value = useMemo(
    () => ({ ...lists, fieldwork, sendStatus, lastFinished, setLastFinished, reload, sendNow, sendAgain }),
    [lists, fieldwork, sendStatus, lastFinished, reload, sendNow, sendAgain],
  );
  return <InterviewsContext.Provider value={value}>{children}</InterviewsContext.Provider>;
}

export function useInterviews(): InterviewsState {
  const value = useContext(InterviewsContext);
  if (!value) throw new Error('useInterviews must be used inside <InterviewsProvider>');
  return value;
}
