import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineError } from '../api/client';
import { useSession, useSessionState } from '../auth/session-context';
import { migrate, oneTransactionAtATime, type SqlDb } from '../db/sql';
import { documentFolder } from '../participants/audio-files';
import { relocateFiles } from '../participants/recorded-interview-store';
import { listForms, listProjects, type LocalForm, type LocalProject } from './form-store';
import { lastFormsSync, syncForms } from './sync-forms';

// The phone's database, and the forms in it, for every screen.

async function prepare(raw: unknown) {
  const db = raw as SqlDb;
  await migrate(db);
  const folder = documentFolder();
  if (folder) await relocateFiles(db, folder);
}

/** Opens the phone's database (fieldnotes.db) and brings its tables up to date before any screen uses it. */
export function DatabaseProvider({ children }: { children: ReactNode }) {
  return (
    <SQLiteProvider databaseName="fieldnotes.db" onInit={prepare}>
      {children}
    </SQLiteProvider>
  );
}

export function useDb(): SqlDb {
  const raw = useSQLiteContext();
  // One wrapper per connection, so every screen shares the same queue.
  return useMemo(() => queued(raw as unknown as SqlDb), [raw]);
}

const wrappers = new WeakMap<object, SqlDb>();
function queued(db: SqlDb): SqlDb {
  let wrapper = wrappers.get(db);
  if (!wrapper) {
    wrapper = oneTransactionAtATime(db);
    wrappers.set(db, wrapper);
  }
  return wrapper;
}

export type FormsStatus =
  | { kind: 'idle' }
  | { kind: 'updating' }
  | { kind: 'updated'; added: number }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

interface FormsState {
  forms: LocalForm[];
  /** The projects this account belongs to (as of the last update). */
  projects: LocalProject[];
  /** When the forms were last brought up to date (the server's time), or null. */
  syncedAt: string | null;
  status: FormsStatus;
  /** Downloads anything new. Never throws: the outcome is in `status`. */
  update(): Promise<void>;
}

const FormsContext = createContext<FormsState | null>(null);

/** Thrown when the server says the session is over during a sync (the phone is then signed out). */
class SessionEnded extends Error {}

export function FormsProvider({ children }: { children: ReactNode }) {
  const db = useDb();
  const session = useSession();
  const sessionState = useSessionState();
  const [forms, setForms] = useState<LocalForm[]>([]);
  const [projects, setProjects] = useState<LocalProject[]>([]);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [status, setStatus] = useState<FormsStatus>({ kind: 'idle' });
  const running = useRef(false);

  // What's already on the phone, at once (no network needed).
  useEffect(() => {
    void (async () => {
      setForms(await listForms(db));
      setProjects(await listProjects(db));
      setSyncedAt(await lastFormsSync(db));
    })();
  }, [db]);

  const serverUrl = sessionState.status === 'signed_in' ? sessionState.serverUrl : null;

  const update = useCallback(async () => {
    if (!serverUrl || running.current) return;
    running.current = true;
    setStatus({ kind: 'updating' });
    try {
      const result = await syncForms(db, serverUrl, async (since) => {
        const answer = await session.authorized((api, token) => api.syncForms(token, since));
        if (!answer) throw new SessionEnded();
        return answer;
      });
      setForms(result.forms);
      setProjects(result.projects);
      setSyncedAt(result.syncedAt);
      setStatus({ kind: 'updated', added: result.added });
    } catch (error) {
      if (error instanceof SessionEnded) setStatus({ kind: 'idle' });
      else if (error instanceof OfflineError) setStatus({ kind: 'offline' });
      else setStatus({ kind: 'error', message: (error as Error).message });
      // Whatever happened, show what the phone has.
      setForms(await listForms(db));
    } finally {
      running.current = false;
    }
  }, [db, serverUrl, session]);

  // Check for new forms each time the app opens signed in, and when it comes
  // back on screen.
  useEffect(() => {
    if (!serverUrl) return;
    void update();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void update();
    });
    return () => subscription.remove();
  }, [serverUrl, update]);

  const value = useMemo(() => ({ forms, projects, syncedAt, status, update }), [forms, projects, syncedAt, status, update]);
  return <FormsContext.Provider value={value}>{children}</FormsContext.Provider>;
}

export function useForms(): FormsState {
  const value = useContext(FormsContext);
  if (!value) throw new Error('useForms must be used inside <FormsProvider>');
  return value;
}
