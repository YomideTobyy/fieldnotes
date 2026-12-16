import { DEFAULT_PREFERENCES, readPreferences, type Preferences, type UpdatePreferencesInput } from '@fieldnotes/shared';
import { runAccountCall, type AccountOutcome } from '../auth/account';
import type { Session } from '../auth/session';
import type { KeyValueStore } from '../auth/storage';
import { t } from '../i18n';

// How this person likes the app to look (Phase 10). The account holds them, so
// the dashboard and every phone share them; a copy stays on this phone, so the
// app looks right from the first moment, also offline. Changing them needs a
// connection (like everything on the Account screen).

const key = (userId: string) => `fieldnotes.preferences.v1.${userId}`;

export interface PreferencesStore {
  state(): Preferences;
  subscribe(listener: () => void): () => void;
  /** Someone is signed in: their copy on this phone, then the server's if it answers. */
  open(userId: string): Promise<void>;
  /** Signed out: the defaults, until someone signs in. */
  close(): void;
  /** Asks the server again (e.g. they were changed on the dashboard). Offline: keeps what is here. */
  refresh(): Promise<void>;
  save(changes: UpdatePreferencesInput): Promise<AccountOutcome<Preferences>>;
}

export function createPreferencesStore(deps: { session: Session; store: KeyValueStore }): PreferencesStore {
  let current: Preferences = DEFAULT_PREFERENCES;
  let userId: string | null = null;
  const listeners = new Set<() => void>();

  function show(next: Preferences) {
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    current = next;
    for (const listener of listeners) listener();
  }

  /** From the server: shown and kept, unless someone else signed in meanwhile. */
  async function keep(owner: string, next: Preferences) {
    if (userId !== owner) return;
    show(next);
    await deps.store.set(key(owner), JSON.stringify(next)).catch(() => undefined);
  }

  const store: PreferencesStore = {
    state: () => current,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async open(id) {
      if (userId === id) return;
      userId = id;
      const raw = await deps.store.get(key(id)).catch(() => null);
      if (userId !== id) return;
      let saved: unknown = null;
      try {
        saved = raw ? JSON.parse(raw) : null;
      } catch {
        // unreadable: the defaults, until the server answers
      }
      show(readPreferences(saved));
      await store.refresh();
    },

    close() {
      userId = null;
      show(DEFAULT_PREFERENCES);
    },

    async refresh() {
      const owner = userId;
      if (!owner) return;
      // Offline, or a server from before Phase 10: what is here stays.
      const reply = await deps.session.authorized((api, token) => api.preferences(token)).catch(() => null);
      if (reply?.ok) await keep(owner, reply.value);
    },

    async save(changes) {
      const owner = userId;
      const result = await runAccountCall(
        () => deps.session.authorized((api, token) => api.savePreferences(token, changes)),
        t('preferences.savingWhat'),
      );
      if (result.ok && owner) await keep(owner, result.value);
      return result;
    },
  };
  return store;
}
