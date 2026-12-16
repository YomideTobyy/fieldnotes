import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createApiClient } from '../api/client';
import { sendFile } from '../participants/audio-files';
import { deviceStore } from './secure-storage';
import { createSession, type Session, type SessionState } from './session';

const SessionContext = createContext<Session | null>(null);

/** One session for the whole app, loaded from the secure store at start. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useMemo(
    () => createSession({ store: deviceStore(), apiFor: (serverUrl) => createApiClient(serverUrl, undefined, undefined, sendFile) }),
    [],
  );
  useEffect(() => {
    void session.load();
  }, [session]);
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside <SessionProvider>');
  return session;
}

/** The session's state; the component re-renders when it changes. */
export function useSessionState(): SessionState {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, session.state, session.state);
}
