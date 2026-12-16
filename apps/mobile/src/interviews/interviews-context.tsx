import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineError } from '../api/client';
import { useSession, useSessionState } from '../auth/session-context';
import { useDb } from '../forms/forms-context';
import { deleteRecordingFile, readRecording } from '../participants/audio-files';
import { queuedParticipants, rememberServerParticipants } from '../participants/participant-store';
import { forgetOldRecorded, recordedSummary } from '../participants/recorded-interview-store';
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
  /** Recorded interviews the server refused. */
  rejected: number;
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
}

const EMPTY: InterviewSummary = { drafts: [], rejected: [], queued: 0, sent: 0, otherAccounts: 0 };
const NO_FIELDWORK: FieldworkSummary = { participantsWaiting: 0, inProgress: 0, waiting: 0, audioWaiting: 0, rejected: 0 };
const RETRY_MS = 3 * 60_000;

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
  const sending = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    setLists(userId ? await summary(db, userId) : EMPTY);
    setFieldwork(
      userId
        ? { participantsWaiting: (await queuedParticipants(db, userId)).length, ...(await recordedSummary(db, userId)) }
        : NO_FIELDWORK,
    );
  }, [db, userId]);

  const sendNow = useCallback((): Promise<void> => {
    if (!userId) return Promise.resolve();
    // Single-flight: a second request while sending waits for the same run.
    sending.current ??= (async () => {
      setSendStatus({ kind: 'sending' });
      try {
        const total = { sent: 0, rejected: 0 };
        const add = (r: { sent: number; rejected: number; sessionEnded: boolean }) => {
          total.sent += r.sent;
          total.rejected += r.rejected;
          return r.sessionEnded;
        };
        const ended =
          add(await uploadParticipants(db, userId, (items) => session.authorized((api, token) => api.sendParticipants(token, items)))) ||
          add(await uploadQueued(db, userId, (items) => session.authorized((api, token) => api.submit(token, items)))) ||
          add(await uploadRecordedInterviews(db, userId, (items) => session.authorized((api, token) => api.sendInterviews(token, items)))) ||
          add(
            await uploadRecordingFiles(db, userId, readRecording, (id, bytes, mimeType) =>
              session.authorized((api, token) => api.uploadRecording(token, id, bytes, mimeType)),
            ),
          );
        setSendStatus(
          ended
            ? { kind: 'error', message: t('survey.yourSessionHasEndedSign') }
            : { kind: 'done', sent: total.sent, rejected: total.rejected },
        );
      } catch (error) {
        setSendStatus(error instanceof OfflineError ? { kind: 'offline' } : { kind: 'error', message: (error as Error).message });
      } finally {
        sending.current = null;
        await reload();
      }
    })();
    return sending.current;
  }, [db, userId, session, reload]);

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
          const known = await session.authorized((api, token) => api.myParticipants(token));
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
    () => ({ ...lists, fieldwork, sendStatus, lastFinished, setLastFinished, reload, sendNow }),
    [lists, fieldwork, sendStatus, lastFinished, reload, sendNow],
  );
  return <InterviewsContext.Provider value={value}>{children}</InterviewsContext.Provider>;
}

export function useInterviews(): InterviewsState {
  const value = useContext(InterviewsContext);
  if (!value) throw new Error('useInterviews must be used inside <InterviewsProvider>');
  return value;
}
