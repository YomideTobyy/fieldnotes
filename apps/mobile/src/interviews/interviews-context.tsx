import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineError } from '../api/client';
import { useSession, useSessionState } from '../auth/session-context';
import { useDb } from '../forms/forms-context';
import { forgetOldSent, summary, type InterviewSummary } from './interview-store';
import { uploadQueued } from './upload';

// The interviews on this phone, and sending them. Sending happens by itself:
// after an interview is finished, when the app comes back to the screen, and
// every few minutes while some are waiting. "Send now" does it at once.

export type SendStatus =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'done'; sent: number; rejected: number }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

interface InterviewsState extends InterviewSummary {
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
const RETRY_MS = 3 * 60_000;

const InterviewsContext = createContext<InterviewsState | null>(null);

export function InterviewsProvider({ children }: { children: ReactNode }) {
  const db = useDb();
  const session = useSession();
  const state = useSessionState();
  const userId = state.status === 'signed_in' ? state.user.id : null;
  const [lists, setLists] = useState<InterviewSummary>(EMPTY);
  const [sendStatus, setSendStatus] = useState<SendStatus>({ kind: 'idle' });
  const [lastFinished, setLastFinished] = useState<string | null>(null);
  const sending = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    setLists(userId ? await summary(db, userId) : EMPTY);
  }, [db, userId]);

  const sendNow = useCallback((): Promise<void> => {
    if (!userId) return Promise.resolve();
    // Single-flight: a second request while sending waits for the same run.
    sending.current ??= (async () => {
      setSendStatus({ kind: 'sending' });
      try {
        const result = await uploadQueued(db, userId, (items) =>
          session.authorized((api, token) => api.submit(token, items)),
        );
        setSendStatus(
          result.sessionEnded
            ? { kind: 'error', message: 'Your session has ended. Sign in again to send.' }
            : { kind: 'done', sent: result.sent, rejected: result.rejected },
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
      await reload();
      await sendNow();
    })();
  }, [db, userId, reload, sendNow]);

  // Back on screen: try again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void sendNow();
    });
    return () => subscription.remove();
  }, [sendNow]);

  // Waiting interviews: keep trying every few minutes while the app is open.
  useEffect(() => {
    if (lists.queued === 0) return;
    const timer = setInterval(() => void sendNow(), RETRY_MS);
    return () => clearInterval(timer);
  }, [lists.queued, sendNow]);

  const value = useMemo(
    () => ({ ...lists, sendStatus, lastFinished, setLastFinished, reload, sendNow }),
    [lists, sendStatus, lastFinished, reload, sendNow],
  );
  return <InterviewsContext.Provider value={value}>{children}</InterviewsContext.Provider>;
}

export function useInterviews(): InterviewsState {
  const value = useContext(InterviewsContext);
  if (!value) throw new Error('useInterviews must be used inside <InterviewsProvider>');
  return value;
}
