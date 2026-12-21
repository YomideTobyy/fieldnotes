import {
  authResponseSchema,
  emailChangeStatusSchema,
  projectSummarySchema,
  publicUserSchema,
  readPreferences,
  recordingUploadResponseSchema,
  recoveryOptionsSchema,
  removedItemsSchema,
  syncFormsResponseSchema,
  syncParticipantsResponseSchema,
  syncSubmissionsResponseSchema,
  type AuthResponse,
  type EmailChangeStatus,
  type Preferences,
  type ProjectSummary,
  type PublicUser,
  type RecoveryOptions,
  type RemovedItems,
  type SignedOutElsewhere,
  type SyncFormsResponse,
  type SyncParticipant,
  type SyncSubmissionsResponseParsed,
  type UpdatePreferencesInput,
} from '@fieldnotes/shared';
import { t } from '../i18n';
import type { FileOutcome } from '../participants/upload-fieldwork';

// Talking to the FieldNotes API from the phone. Plain functions over fetch,
// so they can be tested without a phone (tests pass a fake fetch).

export type Fetch = typeof fetch;

/**
 * The server could not be reached (no signal, wrong address, server down).
 * Offline is normal for this app: callers keep their data and try later.
 */
export class OfflineError extends Error {
  constructor(serverUrl: string, cause: unknown) {
    super(t('errors.cantReachServer', { serverUrl }), { cause });
    this.name = 'OfflineError';
  }
}

/** The server answered with an error that waiting won't fix. */
export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

export type LoginResult = AuthResponse | 'invalid' | 'rate_limited';

/** Creating an account: signed in, or why not (with the server's explanation). */
export type RegisterResult = AuthResponse | { refused: 'email_taken' | 'rate_limited'; message: string };

export interface AccountDetails {
  name: string;
  email: string;
  password: string;
}

/** Joining a project with its code: the project, or why not. */
export type JoinProjectResult = ProjectSummary | { refused: 'no_such_code' | 'rate_limited'; message: string };

/**
 * The answer to a change to your own account (Phase 9): done, or the server's
 * reason (with the field it is about, when there is one).
 */
export type AccountReply<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string; issues: { path: string; message: string }[] };

export interface ApiClient {
  readonly serverUrl: string;
  login(email: string, password: string): Promise<LoginResult>;
  /** null: the refresh token is no longer accepted (the session ended). */
  refresh(refreshToken: string): Promise<AuthResponse | null>;
  logout(refreshToken: string): Promise<void>;
  /** null: the access token is not accepted. */
  me(accessToken: string): Promise<PublicUser | null>;
  /** GET /sync/forms: versions published since `since`. null: the token is not accepted. */
  syncForms(accessToken: string, since: string | undefined): Promise<SyncFormsResponse | null>;
  /** POST /auth/register: creates an account (it belongs to no project yet). */
  register(details: AccountDetails): Promise<RegisterResult>;
  /** POST /projects/join: joins the project with this code, as a field worker. null: the token is not accepted. */
  joinProject(accessToken: string, code: string): Promise<JoinProjectResult | null>;
  /** POST /sync/submissions: one result per interview. null: the token is not accepted. */
  submit(accessToken: string, submissions: unknown[]): Promise<SyncSubmissionsResponseParsed | null>;
  /** POST /sync/participants (Phase 6): one result per participant. */
  sendParticipants(accessToken: string, participants: unknown[]): Promise<SyncSubmissionsResponseParsed | null>;
  /** GET /sync/participants: the participants this account added (e.g. after a reset). */
  myParticipants(accessToken: string): Promise<SyncParticipant[] | null>;
  /**
   * GET /sync/removed (Phase 11b): ids of sent surveys and interviews that a
   * research lead voided or erased. A server older than that: nothing.
   */
  removedItems(accessToken: string): Promise<RemovedItems | null>;
  /** POST /sync/interviews: finished recorded interviews (details; audio follows). */
  sendInterviews(accessToken: string, interviews: unknown[]): Promise<SyncSubmissionsResponseParsed | null>;
  /**
   * PUT /sync/recordings/:id: one audio file. 'uploaded' (now or before);
   * 'rejected' (the server can't take this file: mismatch, too large, gone).
   */
  uploadRecording(accessToken: string, recording: { id: string; uri: string; mimeType: string }, signal?: AbortSignal): Promise<FileOutcome>;
  /** PATCH /me (Phase 9): your name. null: the token is not accepted. */
  renameMe(accessToken: string, name: string): Promise<AccountReply<PublicUser> | null>;
  /** POST /me/password: your other sign-ins end, this one stays. */
  changePassword(accessToken: string, currentPassword: string, newPassword: string): Promise<AccountReply<SignedOutElsewhere> | null>;
  /** POST /me/sign-out-others: every sign-in of yours except this phone's ends. */
  signOutOthers(accessToken: string): Promise<AccountReply<SignedOutElsewhere> | null>;
  /** GET /me/preferences (Phase 10): how this person likes things to look. */
  preferences(accessToken: string): Promise<AccountReply<Preferences> | null>;
  /** PATCH /me/preferences: only what changes. */
  savePreferences(accessToken: string, changes: UpdatePreferencesInput): Promise<AccountReply<Preferences> | null>;
  /** GET /me/email-change: whether this server can change email addresses, and a change that is waiting. */
  emailChange(accessToken: string): Promise<AccountReply<EmailChangeStatus> | null>;
  /** POST /me/email-change: sends the link to the new address. */
  requestEmailChange(accessToken: string, newEmail: string, currentPassword: string): Promise<AccountReply<EmailChangeStatus> | null>;
  /** DELETE /me/email-change. */
  cancelEmailChange(accessToken: string): Promise<AccountReply<null> | null>;
  /** POST /projects/:id/leave. */
  leaveProject(accessToken: string, projectId: string): Promise<AccountReply<null> | null>;
  /** GET /auth/recovery-options (Phase 9): can this server email reset links? */
  recoveryOptions(): Promise<RecoveryOptions>;
  /** POST /auth/forgot-password: 'sent' is the answer whether or not the account exists. */
  forgotPassword(email: string): Promise<'sent' | 'off' | 'rate_limited'>;
}

/**
 * "192.168.1.20:3000" -> "http://192.168.1.20:3000"; trailing slashes go.
 * null if it isn't an http(s) address.
 */
export function normalizeServerUrl(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.search || url.hash || url.username || url.password) return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Sends a file as the body of a PUT. Null: the file is not on this phone any
 * more. Throws when the server can't be reached. Not subject to the time limit
 * below: an hour's recording takes minutes on a weak signal, and gives up only
 * when nothing moves any more.
 */
export type SendFile = (url: string, uri: string, headers: Record<string, string>, signal?: AbortSignal) => Promise<{ status: number; body: string } | null>;

const noFiles: SendFile = async () => {
  throw new Error('This client was made without a way to send files.');
};

/** Does this answer say that the server has the whole recording? */
function confirms(body: string, id: string): boolean {
  try {
    const answer = recordingUploadResponseSchema.safeParse(JSON.parse(body));
    return answer.success && answer.data.id === id.toLowerCase();
  } catch {
    return false;
  }
}

export function createApiClient(serverUrl: string, fetchImpl: Fetch = fetch, timeoutMs = 20_000, sendFile: SendFile = noFiles): ApiClient {
  async function call(path: string, init: RequestInit): Promise<Response> {
    // A time limit, so a dead connection doesn't hang the app. (AbortController
    // plus a timer, rather than AbortSignal.timeout(), which not every phone's
    // JavaScript engine has.)
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(`${serverUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init.headers },
        signal: abort.signal,
      });
    } catch (error) {
      throw new OfflineError(serverUrl, error);
    } finally {
      clearTimeout(timer);
    }
    // A gateway or overloaded server is as good as offline: try again later.
    if (response.status >= 500) throw new OfflineError(serverUrl, new Error(`HTTP ${response.status}`));
    return response;
  }

  const post = (path: string, body: unknown) => call(path, { method: 'POST', body: JSON.stringify(body) });

  async function messageOf(res: Response): Promise<string> {
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return typeof body?.message === 'string' ? body.message : t('errors.serverAnsweredStatus', { status: res.status });
  }

  /** A change to your own account: done, refused (with the server's reason), or null when the token is not accepted. */
  async function account<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    accessToken: string,
    body: unknown,
    parse: (json: unknown) => T,
  ): Promise<AccountReply<T> | null> {
    const res = await call(path, {
      method,
      headers: { authorization: `Bearer ${accessToken}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.status === 401) return null;
    if (res.ok) return { ok: true, value: parse(res.status === 204 ? null : await res.json()) };
    const json = (await res.json().catch(() => null)) as { message?: unknown; issues?: unknown } | null;
    const issues = Array.isArray(json?.issues)
      ? (json.issues as unknown[]).filter(
          (i): i is { path: string; message: string } =>
            typeof (i as { path?: unknown })?.path === 'string' && typeof (i as { message?: unknown })?.message === 'string',
        )
      : [];
    const message =
      typeof json?.message === 'string' && json.message !== 'Validation failed'
        ? json.message
        : (issues[0]?.message ?? t('errors.serverAnsweredStatus', { status: res.status }));
    return { ok: false, status: res.status, message, issues };
  }

  const signedOut = (json: unknown): SignedOutElsewhere => ({
    signedOut: Number((json as { signedOut?: unknown } | null)?.signedOut ?? 0),
  });

  return {
    serverUrl,
    renameMe: (token, name) => account('PATCH', '/me', token, { name }, (json) => publicUserSchema.parse(json)),
    changePassword: (token, currentPassword, newPassword) =>
      account('POST', '/me/password', token, { currentPassword, newPassword }, signedOut),
    signOutOthers: (token) => account('POST', '/me/sign-out-others', token, undefined, signedOut),
    preferences: (token) => account('GET', '/me/preferences', token, undefined, readPreferences),
    savePreferences: (token, changes) => account('PATCH', '/me/preferences', token, changes, readPreferences),
    emailChange: (token) => account('GET', '/me/email-change', token, undefined, (json) => emailChangeStatusSchema.parse(json)),
    requestEmailChange: (token, newEmail, currentPassword) =>
      account('POST', '/me/email-change', token, { newEmail, currentPassword }, (json) => emailChangeStatusSchema.parse(json)),
    cancelEmailChange: (token) => account('DELETE', '/me/email-change', token, undefined, () => null),
    leaveProject: (token, projectId) =>
      account('POST', `/projects/${encodeURIComponent(projectId)}/leave`, token, undefined, () => null),
    async recoveryOptions() {
      const res = await call('/auth/recovery-options', {});
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return recoveryOptionsSchema.parse(await res.json());
    },
    async forgotPassword(email) {
      const res = await post('/auth/forgot-password', { email });
      if (res.status === 202) return 'sent';
      if (res.status === 404) return 'off';
      if (res.status === 429) return 'rate_limited';
      throw new ServerError(await messageOf(res), res.status);
    },
    async login(email, password) {
      const res = await post('/auth/login', { email, password });
      if (res.status === 429) return 'rate_limited';
      // Only 401 means "wrong email or password". Anything else (e.g. 400, a
      // request the server didn't understand) is reported with its message.
      if (res.status === 401) return 'invalid';
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return authResponseSchema.parse(await res.json());
    },
    async refresh(refreshToken) {
      const res = await post('/auth/refresh', { refreshToken });
      if (res.status === 401 || res.status === 400) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return authResponseSchema.parse(await res.json());
    },
    async logout(refreshToken) {
      await post('/auth/logout', { refreshToken });
    },
    async me(accessToken) {
      const res = await call('/me', { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return publicUserSchema.parse(await res.json());
    },
    async syncForms(accessToken, since) {
      const query = since ? `?${new URLSearchParams({ since })}` : '';
      const res = await call(`/sync/forms${query}`, { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return syncFormsResponseSchema.parse(await res.json());
    },
    async register(details) {
      const res = await post('/auth/register', details);
      if (res.status === 409) return { refused: 'email_taken', message: await messageOf(res) };
      if (res.status === 429) return { refused: 'rate_limited', message: await messageOf(res) };
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return authResponseSchema.parse(await res.json());
    },
    async joinProject(accessToken, code) {
      const res = await call('/projects/join', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ code }),
      });
      if (res.status === 401) return null;
      if (res.status === 404) return { refused: 'no_such_code', message: await messageOf(res) };
      if (res.status === 429) return { refused: 'rate_limited', message: await messageOf(res) };
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return projectSummarySchema.parse(await res.json());
    },
    async sendParticipants(accessToken, participants) {
      const res = await call('/sync/participants', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ participants }),
      });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return syncSubmissionsResponseSchema.parse(await res.json());
    },
    async myParticipants(accessToken) {
      const res = await call('/sync/participants', { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return syncParticipantsResponseSchema.parse(await res.json()).participants;
    },
    async removedItems(accessToken) {
      const res = await call('/sync/removed', { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (res.status === 404) return { voided: [], erased: [] };
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return removedItemsSchema.parse(await res.json());
    },
    async sendInterviews(accessToken, interviews) {
      const res = await call('/sync/interviews', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ interviews }),
      });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return syncSubmissionsResponseSchema.parse(await res.json());
    },
    async uploadRecording(accessToken, { id, uri, mimeType }, signal) {
      let answer: Awaited<ReturnType<SendFile>>;
      try {
        answer = await sendFile(`${serverUrl}/sync/recordings/${id}`, uri, { authorization: `Bearer ${accessToken}`, 'content-type': mimeType }, signal);
      } catch (error) {
        throw new OfflineError(serverUrl, error);
      }
      if (!answer) return 'gone';
      const { status, body } = answer;
      if (status === 401) return null;
      if (status >= 200 && status < 300) {
        // Only FieldNotes' own answer about this very recording counts. A page
        // in between (a Wi-Fi sign-in page, say) also answers "200 OK", and the
        // phone deletes uploaded recordings after a while.
        if (confirms(body, id)) return 'uploaded';
        throw new OfflineError(serverUrl, new Error('Something else than FieldNotes answered.'));
      }
      // 408: it took too long. 5xx: a busy server. Both: try again later.
      if (status >= 500 || status === 408) throw new OfflineError(serverUrl, new Error(`HTTP ${status}`));
      // 404 (not this account's, or the interview never arrived), 413, 415, 422:
      // sending the same file again won't help.
      if ([404, 413, 415, 422].includes(status)) return 'rejected';
      throw new ServerError(await messageOf(new Response(body, { status })), status);
    },
    async submit(accessToken, submissions) {
      const res = await call('/sync/submissions', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ submissions }),
      });
      if (res.status === 401) return null;
      if (!res.ok) throw new ServerError(await messageOf(res), res.status);
      return syncSubmissionsResponseSchema.parse(await res.json());
    },
  };
}
