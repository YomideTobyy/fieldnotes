import type { Preferences } from '@fieldnotes/shared';
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { deviceStore } from '../auth/secure-storage';
import { useSession, useSessionState } from '../auth/session-context';
import { applyStyle } from '../i18n';
import { createPreferencesStore, type PreferencesStore } from './preferences';
import { PreferencesValue } from './use-preferences';

const StoreContext = createContext<PreferencesStore | null>(null);

/** The signed-in person's preferences for the whole app (the defaults when nobody is signed in). */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const state = useSessionState();
  const store = useMemo(() => createPreferencesStore({ session, store: deviceStore() }), [session]);
  const userId = state.status === 'signed_in' ? state.user.id : null;

  useEffect(() => {
    if (userId) void store.open(userId);
    else store.close();
  }, [store, userId]);

  const preferences: Preferences = useSyncExternalStore(store.subscribe, store.state, store.state);
  // Before the screens below are drawn, so they are drawn in the new language.
  useMemo(() => applyStyle(preferences), [preferences]);

  return (
    <StoreContext.Provider value={store}>
      <PreferencesValue.Provider value={preferences}>{children}</PreferencesValue.Provider>
    </StoreContext.Provider>
  );
}

export function usePreferencesStore(): PreferencesStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('usePreferencesStore must be used inside <PreferencesProvider>');
  return store;
}
