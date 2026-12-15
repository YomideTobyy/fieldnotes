import { joinProjectSchema, registerSchema, updateMeSchema, type AuthResponse, type ProjectSummary, type PublicUser } from '@fieldnotes/shared';
import { z } from 'zod';
import { normalizeServerUrl, OfflineError, type AccountDetails, type ApiClient } from '../api/client';
import { runAccountCall, type AccountOutcome } from './account';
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
/** The last server signed in to: pre-filled next time (kept after signing out). */
const LAST_SERVER_KEY = 'fieldnotes.last-server.v1';
/** Refresh when the access token has less than this left. */
const REFRESH_MARGIN_MS = 30_000;

const storedSchema = z.object({
  serverUrl: z.string(),
  // (Sessions saved before projects existed also had a role: it is ignored.)
  user: z.object({ id: z.string(), email: z.string(), name: z.string() }),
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

export type SignInError =
  | 'bad_address'
  | 'invalid'
  | 'rate_limited'
  | 'offline'
  | 'server'
  | 'not_allowed'
  // Creating an account:
  | 'details' // something to fix in the form (message says what)
  | 'email_taken';

export type SignInResult =
  | { ok: true }
  | { ok: false; error: SignInError; serverUrl?: string; message?: string };

/**
 * What the sign-in screen shows: a title that says which kind of problem it
 * is, then what to do. "Can't reach the server" (nothing answered) and
 * "Wrong email or password" (the server answered: no) never look alike, and
 * both name the server that was tried.
 */
export function signInMessage(result: Exclude<SignInResult, { ok: true }>): { title: string; detail: string } {
  const at = result.serverUrl ? ` at ${result.serverUrl}` : '';
  switch (result.error) {
    case 'bad_address':
      return { title: 'Check the server address', detail: 'Enter it like 192.168.1.20:3000.' };
    case 'offline':
      return {
        title: "Can't reach the server",
        detail: `Nothing answered${at}. Check the address, that the server is running, and that this phone is on the same Wi-Fi as it (or has a connection).`,
      };
    case 'invalid':
      return {
        title: 'Wrong email or password',
        detail: `The server${at} answered, but didn't accept this email and password.`,
      };
    case 'rate_limited':
      return { title: 'Too many attempts', detail: 'Please wait a few minutes and try again.' };
    case 'not_allowed':
      return { title: 'Not allowed', detail: 'This account cannot collect interviews.' };
    case 'details':
      return { title: 'Check your details', detail: result.message ?? 'Some details are missing or not valid.' };
    case 'email_taken':
      return {
        title: 'This email already has an account',
        detail: `Sign in with it instead (on the sign-in screen), or use another email.`,
      };
    case 'server':
      return {
        title: 'The server refused the sign-in',
        detail: result.message ?? `The server${at} could not sign you in. Please try again later.`,
      };
  }
}

export type JoinProjectOutcome =
  | { ok: true; project: ProjectSummary }
  | { ok: false; title: string; detail: string };

export interface Session {
  state(): SessionState;
  subscribe(listener: (state: SessionState) => void): () => void;
  /** Reads the stored session at app start. */
  load(): Promise<void>;
  signIn(serverAddress: string, email: string, password: string): Promise<SignInResult>;
  /** Creates an account on the server, then signs in. It joins projects afterwards, with their codes. */
  signUp(serverAddress: string, details: AccountDetails): Promise<SignInResult>;
  /** Joins a project with its code (as a field worker). Needs a connection. */
  joinProject(code: string): Promise<JoinProjectOutcome>;
  /** Changes your name on the server, then here (Phase 9). Needs a connection. */
  rename(name: string): Promise<AccountOutcome<string>>;
  /** The server address used last time, if any (to pre-fill the screens). */
  lastServer(): Promise<string | null>;
  /**
   * A valid access token, refreshed first if needed. null if the session has
   * ended (the phone is then signed out). Throws OfflineError when offline.
   */
  accessToken(): Promise<string | null>;
  /**
   * Runs an API call with a valid token. If the server still rejects it
   * (`call` returns null), refreshes once and tries again; if the session has
   * ended, the phone is signed out and this returns null. Throws OfflineError
   * when offline.
   */
  authorized<T>(call: (api: ApiClient, accessToken: string) => Promise<T | null>): Promise<T | null>;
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
      user: { id: user.id, email: user.email, name: user.name },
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

  /** Signed in: keep the session and remember the server for next time. */
  async function begin(serverUrl: string, auth: AuthResponse) {
    const next = fromAuth(serverUrl, auth);
    await save(next);
    await deps.store.set(LAST_SERVER_KEY, serverUrl).catch(() => undefined);
    setState({ status: 'signed_in', serverUrl, user: next.user });
  }

  async function accessToken(): Promise<string | null> {
    if (!stored) return null;
    if (stored.accessExpiresAt - now() > REFRESH_MARGIN_MS) return stored.accessToken;
    return refreshOnce(stored);
  }

  /** Single-flight: everyone needing a refresh at the same moment shares one. */
  function refreshOnce(current: Stored): Promise<string | null> {
    refreshing ??= refresh(current).finally(() => {
      refreshing = null;
    });
    return refreshing;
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

  const session: Session = {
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
        if (error instanceof OfflineError) return { ok: false, error: 'offline', serverUrl };
        return { ok: false, error: 'server', serverUrl, message: (error as Error).message };
      }
      if (result === 'invalid' || result === 'rate_limited') return { ok: false, error: result, serverUrl };
      await begin(serverUrl, result);
      return { ok: true };
    },

    async signUp(serverAddress, details) {
      const serverUrl = normalizeServerUrl(serverAddress);
      if (!serverUrl) return { ok: false, error: 'bad_address' };
      // The same rules the server applies, checked here first (also offline).
      const parsed = registerSchema.safeParse(details);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        const field = { name: 'Name', email: 'Email', password: 'Password' }[String(issue.path[0])];
        return { ok: false, error: 'details', serverUrl, message: field ? `${field}: ${issue.message}` : issue.message };
      }
      let result;
      try {
        // Sent as typed (trimmed): the server normalizes the email itself.
        result = await deps.apiFor(serverUrl).register({
          name: details.name.trim(),
          email: details.email.trim(),
          password: details.password,
        });
      } catch (error) {
        if (error instanceof OfflineError) return { ok: false, error: 'offline', serverUrl };
        return { ok: false, error: 'server', serverUrl, message: (error as Error).message };
      }
      if ('refused' in result) {
        return { ok: false, error: result.refused, serverUrl, message: result.message };
      }
      await begin(serverUrl, result);
      return { ok: true };
    },

    async joinProject(code) {
      const parsed = joinProjectSchema.safeParse({ code });
      if (!parsed.success) {
        return { ok: false, title: 'Type the code', detail: 'Enter the join code your research lead gave you, e.g. K7MP-Q2XR.' };
      }
      let result;
      try {
        result = await session.authorized((api, token) => api.joinProject(token, parsed.data.code));
      } catch (error) {
        if (error instanceof OfflineError) {
          return { ok: false, title: "Can't reach the server", detail: 'Joining a project needs a connection, once. Try again when you have one.' };
        }
        return { ok: false, title: 'Something went wrong', detail: (error as Error).message };
      }
      if (result === null) {
        return { ok: false, title: 'Signed out', detail: 'Your session has ended. Please sign in again.' };
      }
      if ('refused' in result) {
        return result.refused === 'rate_limited'
          ? { ok: false, title: 'Too many attempts', detail: 'Please wait a few minutes and try again.' }
          : { ok: false, title: 'No project has this code', detail: "Check the code with your research lead. Codes can be replaced, so it may have changed." };
      }
      return { ok: true, project: result };
    },

    async rename(name) {
      const parsed = updateMeSchema.safeParse({ name });
      if (!parsed.success) {
        return { ok: false, title: parsed.error.issues[0]!.message, detail: 'Please type your name.', field: 'name' };
      }
      const result = await runAccountCall(
        () => session.authorized((api, token) => api.renameMe(token, parsed.data.name)),
        'Changing your name',
      );
      if (!result.ok) return result;
      if (stored) {
        await save({ ...stored, user: { ...stored.user, name: result.value.name } });
        setState({ status: 'signed_in', serverUrl: stored.serverUrl, user: stored.user });
      }
      return { ok: true, value: result.value.name };
    },

    async lastServer() {
      return deps.store.get(LAST_SERVER_KEY).catch(() => null);
    },

    accessToken,

    async authorized(call) {
      const first = await accessToken();
      if (!first || !stored) return null;
      const api = deps.apiFor(stored.serverUrl);
      const result = await call(api, first);
      if (result !== null) return result;
      // The token was refused although it looked valid (e.g. the session was
      // revoked, or the phone's clock is off): one refresh decides.
      const current = stored as Stored | null;
      if (!current || current.accessToken !== first) return null;
      const second = await refreshOnce(current);
      return second ? call(api, second) : null;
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
  return session;
}
