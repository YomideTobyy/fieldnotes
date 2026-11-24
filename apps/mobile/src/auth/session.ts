import type { AuthResponse, PublicUser } from '@fieldnotes/shared';
import { z } from 'zod';
import { normalizeServerUrl, OfflineError, type ApiClient } from '../api/client';
import type { KeyValueStore } from './storage';

// The phone's session: who is signed in, to which server, and their tokens.
//
// Offline-first: once signed in, the app opens signed in without a network
// (the session is kept in the secure store). Tokens are refreshed only when
// the app actually talks to the server. Only a server answer that the session
// has ended (deactivated, password reset, signed out elsewhere) signs the
// phone out; being offline never does.
//
// The API's refresh tokens work once (a second use ends the session), so
// refreshing is "single-flight": requests that need a new token at the same
// moment share one refresh.

const STORAGE_KEY = 'fieldnotes.session.v1';
/** Refresh when the access token has less than this left. */
const REFRESH_MARGIN_MS = 30_000;

const storedSchema = z.object({
  serverUrl: z.string(),
  user: z.object({ id: z.string(), email: z.string(), name: z.string(), role: z.enum(['ADMIN', 'ENUMERATOR']) }),
  accessToken: z.string(),
  accessExpiresAt: z.number(),
  refreshToken: z.string(),
});
type Stored = z.infer<typeof storedSchema>;

export type SessionUser = Stored['user'];

export type SessionState =
  | { status: 'loading' }
  | { status: 'signed_out'; reason?: 'ended' }
  | { status: 'signed_in'; serverUrl: string; user: SessionUser };

export type SignInResult =
  | { ok: true }
  | { ok: false; error: 'bad_address' | 'invalid' | 'rate_limited' | 'offline' | 'server' | 'not_allowed'; message?: string };

export const SIGN_IN_MESSAGES: Record<Exclude<SignInResult, { ok: true }>['error'], string> = {
  bad_address: 'Enter the server address, e.g. 192.168.1.20:3000.',
  invalid: 'Wrong email or password.',
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
  offline: "Can't reach the server. Check the address, and that this phone has a connection (or is on the same Wi-Fi).",
  server: 'The server could not sign you in. Please try again later.',
  not_allowed: 'This account cannot collect interviews.',
};

export interface Session {
  state(): SessionState;
  subscribe(listener: (state: SessionState) => void): () => void;
  /** Reads the stored session at app start. */
  load(): Promise<void>;
  signIn(serverAddress: string, email: string, password: string): Promise<SignInResult>;
  /**
   * A valid access token, refreshed first if needed. null if the session has
   * ended (the phone is then signed out). Throws OfflineError when offline.
   */
  accessToken(): Promise<string | null>;
  signOut(): Promise<void>;
}

export function createSession(deps: {
  store: KeyValueStore;
  apiFor: (serverUrl: string) => ApiClient;
  now?: () => number;
}): Session {
  const now = deps.now ?? Date.now;
  let state: SessionState = { status: 'loading' };
  let stored: Stored | null = null;
  let refreshing: Promise<string | null> | null = null;
  const listeners = new Set<(state: SessionState) => void>();

  function setState(next: SessionState) {
    state = next;
    for (const listener of listeners) listener(state);
  }

  async function save(next: Stored | null) {
    stored = next;
    if (next) await deps.store.set(STORAGE_KEY, JSON.stringify(next));
    else await deps.store.remove(STORAGE_KEY);
  }

  function fromAuth(serverUrl: string, auth: AuthResponse): Stored {
    const user: PublicUser = auth.user;
    return {
      serverUrl,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      accessToken: auth.accessToken,
      accessExpiresAt: now() + auth.expiresIn * 1000,
      refreshToken: auth.refreshToken,
    };
  }

  /** The server says the session is over: forget it here too. */
  async function ended() {
    await save(null);
    setState({ status: 'signed_out', reason: 'ended' });
  }

  async function refresh(current: Stored): Promise<string | null> {
    const auth = await deps.apiFor(current.serverUrl).refresh(current.refreshToken);
    if (!auth) {
      await ended();
      return null;
    }
    const next = fromAuth(current.serverUrl, auth);
    await save(next);
    setState({ status: 'signed_in', serverUrl: next.serverUrl, user: next.user });
    return next.accessToken;
  }

  return {
    state: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async load() {
      const raw = await deps.store.get(STORAGE_KEY).catch(() => null);
      const parsed = raw ? storedSchema.safeParse(JSON.parse(raw)) : null;
      if (parsed?.success) {
        stored = parsed.data;
        setState({ status: 'signed_in', serverUrl: stored.serverUrl, user: stored.user });
      } else {
        if (raw) await deps.store.remove(STORAGE_KEY); // unreadable: start clean
        setState({ status: 'signed_out' });
      }
    },

    async signIn(serverAddress, email, password) {
      const serverUrl = normalizeServerUrl(serverAddress);
      if (!serverUrl) return { ok: false, error: 'bad_address' };
      const api = deps.apiFor(serverUrl);
      let result;
      try {
        result = await api.login(email.trim(), password);
      } catch (error) {
        if (error instanceof OfflineError) return { ok: false, error: 'offline' };
        return { ok: false, error: 'server', message: (error as Error).message };
      }
      if (result === 'invalid' || result === 'rate_limited') return { ok: false, error: result };
      if (result.user.role !== 'ENUMERATOR' && result.user.role !== 'ADMIN') {
        await api.logout(result.refreshToken).catch(() => undefined);
        return { ok: false, error: 'not_allowed' };
      }
      const next = fromAuth(serverUrl, result);
      await save(next);
      setState({ status: 'signed_in', serverUrl, user: next.user });
      return { ok: true };
    },

    async accessToken() {
      if (!stored) return null;
      if (stored.accessExpiresAt - now() > REFRESH_MARGIN_MS) return stored.accessToken;
      // Single-flight: everyone waiting gets the same refresh.
      refreshing ??= refresh(stored).finally(() => {
        refreshing = null;
      });
      return refreshing;
    },

    async signOut() {
      const current = stored;
      await save(null);
      setState({ status: 'signed_out' });
      // Ends the session at the server too, if it can be reached. Offline,
      // the phone is still signed out; the server session simply expires.
      if (current) {
        await deps.apiFor(current.serverUrl).logout(current.refreshToken).catch(() => undefined);
      }
    },
  };
}
