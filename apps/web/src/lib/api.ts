import {
  authResponseSchema,
  meResponseSchema,
  recoveryOptionsSchema,
  type AuthResponse,
  type MeResponse,
  type RecoveryOptions,
} from '@fieldnotes/shared';

// Talking to the FieldNotes API from the web server. The browser never calls
// the API: it only talks to this server, which adds the access token here.

export type Fetch = typeof fetch;

/** The API could not be reached, or answered with a server error. */
export class ApiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiUnavailableError';
  }
}

export interface ApiClient {
  /** POST /auth/login. null for wrong credentials; 'rate_limited' for 429. */
  /** clientIp: the visitor's address (see client-address.ts), for the API's rate limits. */
  login(email: string, password: string, clientIp?: string | null): Promise<AuthResponse | null | 'rate_limited'>;
  /** POST /auth/refresh. null if the token is no longer valid (the session ended). */
  refresh(refreshToken: string, clientIp?: string | null): Promise<AuthResponse | null>;
  /** POST /auth/logout. Never fails for a bad token (the API always answers 204). */
  logout(refreshToken: string): Promise<void>;
  /** GET /me. null if the access token is not (or no longer) accepted. */
  me(accessToken: string): Promise<MeResponse | null>;
  /** POST /auth/register: a new account, signed in; or why not. */
  register(
    input: { email: string; password: string; name: string },
    clientIp?: string | null,
  ): Promise<AuthResponse | 'email_taken' | 'rate_limited' | 'invalid'>;
  /** Any authenticated GET, parsed as JSON. null on 401. */
  get<T>(path: string, accessToken: string): Promise<T | null>;
  /**
   * A call that needs no sign-in (Phase 9: reset links, forgot password),
   * passing on the visitor's address for the API's rate limits. Returns the
   * status and body (4xx included); throws on 5xx.
   */
  publicPost(path: string, body: unknown, clientIp: string | null): Promise<ApiReply>;
  /** What "Forgot password?" can offer on this server (Phase 9). */
  recoveryOptions(): Promise<RecoveryOptions>;
  /** An authenticated change. Returns the status and body (4xx included); throws on 5xx. */
  send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, accessToken: string, body?: unknown): Promise<ApiReply>;
  /**
   * An authenticated GET whose body is passed on as a stream (a file
   * download). No overall time limit: a large file may take a while.
   */
  download(path: string, accessToken: string, headers?: Record<string, string>): Promise<Response>;
}

export interface ApiReply {
  status: number;
  body: unknown;
}

export function createApiClient(baseUrl: string, fetchImpl: Fetch = fetch): ApiClient {
  async function call(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init.headers },
        // Never cache: every answer depends on who is asking.
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new ApiUnavailableError(`The FieldNotes API at ${baseUrl} is not reachable (${(error as Error).message}).`);
    }
    if (response.status >= 500) {
      throw new ApiUnavailableError(`The FieldNotes API answered ${response.status} for ${path}.`);
    }
    return response;
  }

  const post = (path: string, body: unknown, clientIp?: string | null) =>
    call(path, { method: 'POST', body: JSON.stringify(body), headers: clientIp ? { 'x-forwarded-for': clientIp } : {} });

  return {
    async login(email, password, clientIp) {
      const res = await post('/auth/login', { email, password }, clientIp);
      if (res.status === 429) return 'rate_limited';
      if (!res.ok) return null; // 400 (malformed) and 401 look the same to the user
      return authResponseSchema.parse(await res.json());
    },
    async refresh(refreshToken, clientIp) {
      const res = await post('/auth/refresh', { refreshToken }, clientIp);
      if (res.status === 401 || res.status === 400) return null;
      if (!res.ok) throw new ApiUnavailableError(`Refreshing the session failed (${res.status}).`);
      return authResponseSchema.parse(await res.json());
    },
    async publicPost(path, body, clientIp) {
      const res = await post(path, body, clientIp);
      return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
    },
    async recoveryOptions() {
      const res = await call('/auth/recovery-options', {});
      if (!res.ok) throw new ApiUnavailableError(`GET /auth/recovery-options answered ${res.status}.`);
      return recoveryOptionsSchema.parse(await res.json());
    },
    async logout(refreshToken) {
      await post('/auth/logout', { refreshToken });
    },
    async register(input, clientIp) {
      const res = await post('/auth/register', input, clientIp);
      if (res.status === 409) return 'email_taken';
      if (res.status === 429) return 'rate_limited';
      if (!res.ok) return 'invalid';
      return authResponseSchema.parse(await res.json());
    },
    async me(accessToken) {
      const res = await call('/me', { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (!res.ok) throw new ApiUnavailableError(`GET /me answered ${res.status}.`);
      return meResponseSchema.parse(await res.json());
    },
    async get<T>(path: string, accessToken: string) {
      const res = await call(path, { headers: { authorization: `Bearer ${accessToken}` } });
      if (res.status === 401) return null;
      if (!res.ok) throw new ApiUnavailableError(`GET ${path} answered ${res.status}.`);
      return (await res.json()) as T;
    },
    async send(method, path, accessToken, body) {
      const res = await call(path, {
        method,
        headers: { authorization: `Bearer ${accessToken}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return { status: res.status, body: parsed };
    },
    async download(path, accessToken, headers = {}) {
      try {
        return await fetchImpl(`${baseUrl}${path}`, {
          headers: { ...headers, authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
        });
      } catch (error) {
        throw new ApiUnavailableError(`The FieldNotes API at ${baseUrl} is not reachable (${(error as Error).message}).`);
      }
    },
  };
}
