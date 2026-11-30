import type { ErrorCode, Platform } from '@viaucloudy/contracts';

/**
 * Transport layer shared by every domain API. Platform-agnostic: uses the global `fetch` (browser, React
 * Native, Node 18+, Tizen/webOS Chromium). Handles bearer auth, transparent token refresh (single-flight),
 * query strings and error decoding.
 */

export interface StoredTokens {
  accessToken: string | null;
  /** Native apps only. The web app relies on the httpOnly `vc_refresh` cookie instead. */
  refreshToken: string | null;
}

/** Where tokens live: memory (web), SecureStore (mobile), localStorage (TV web apps) ... */
export interface TokenStore {
  get(): StoredTokens | Promise<StoredTokens>;
  set(tokens: StoredTokens): void | Promise<void>;
  clear(): void | Promise<void>;
}

export class MemoryTokenStore implements TokenStore {
  private tokens: StoredTokens = { accessToken: null, refreshToken: null };
  get() {
    return this.tokens;
  }
  set(tokens: StoredTokens) {
    this.tokens = tokens;
  }
  clear() {
    this.tokens = { accessToken: null, refreshToken: null };
  }
}

export interface ClientIdentity {
  platform: Platform;
  /** Shown in "Manage devices". */
  deviceName: string;
  appVersion?: string;
}

export interface ApiClientOptions {
  /** Origin of the deployment, e.g. "https://watch.example.com" or "" for same-origin web. No trailing slash. */
  baseUrl: string;
  tokenStore?: TokenStore;
  identity: ClientIdentity;
  /** Web: true → sends `X-Client: web` + credentials so the refresh token lives in an httpOnly cookie. */
  cookieRefresh?: boolean;
  fetch?: typeof fetch;
  /** Called when refresh fails and the user must sign in again. */
  onSessionExpired?: () => void;
  /** Called whenever new tokens are issued (login, refresh, profile switch). */
  onTokens?: (tokens: StoredTokens) => void;
  /**
   * Called when an authenticated request fails with an `ApiError` other than 401, with the access token the request
   * was sent with (null when none was stored). Resolve true to send the request **once** more, with the access
   * token stored by then — e.g. after replacing a token the server refused as stale; false (or a rejection) rejects
   * the request with the error. Only answer true for refusals the server gives before changing anything.
   * `createAppClient` (app-core) sets it to `SessionStore.recoverRefusedProfile`.
   */
  recover?: (error: ApiError, accessToken: string | null) => Promise<boolean>;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode | (string & {}),
    message: string,
    public readonly details?: unknown,
    /**
     * The decoded response body (parsed JSON, else the raw text; undefined when empty). Usually the
     * `{ error: { code, message, details } }` envelope, but some endpoints answer an error status with a regular
     * payload — e.g. `GET /health` → 503 with a `HealthStatus` while the database is unreachable.
     */
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  is(code: ErrorCode | (string & {})): boolean {
    return this.code === code;
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Default true. Set false for public endpoints (no Authorization header, no refresh retry). */
  auth?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /**
   * Browsers: let the request outlive the page (`fetch(…, { keepalive: true })`), e.g. the final playback stop
   * sent from `pagehide` when a tab closes. Bodies are limited to 64 KB.
   */
  keepalive?: boolean;
}

export const API_PREFIX = '/api/v1';

export function buildQuery(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

interface RefreshResponse {
  accessToken: string;
  refreshToken?: string;
}

export class HttpClient {
  readonly baseUrl: string;
  readonly tokens: TokenStore;
  readonly identity: ClientIdentity;
  private readonly fetchImpl: typeof fetch;
  private refreshing: Promise<boolean> | null = null;

  constructor(private readonly opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.tokens = opts.tokenStore ?? new MemoryTokenStore();
    this.identity = opts.identity;
    this.fetchImpl = opts.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  /** Absolute URL for an API path (path starts with "/", without the /api/v1 prefix). */
  url(path: string, query?: Query): string {
    return `${this.baseUrl}${API_PREFIX}${path}${buildQuery(query)}`;
  }

  get usesCookieRefresh(): boolean {
    return !!this.opts.cookieRefresh;
  }

  /** Persist tokens returned by login/register/refresh/profile-select endpoints. */
  async storeTokens(tokens: { accessToken: string; refreshToken?: string | null }): Promise<void> {
    const current = await this.tokens.get();
    const next: StoredTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? current.refreshToken,
    };
    await this.tokens.set(next);
    this.opts.onTokens?.(next);
  }

  async clearTokens(): Promise<void> {
    await this.tokens.clear();
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const auth = options.auth ?? true;
    let sent = await this.send(method, path, options, auth);
    if (sent.response.status === 401 && auth) {
      if (await this.refresh()) sent = await this.send(method, path, options, auth);
      else this.opts.onSessionExpired?.();
    }
    if (!auth || !this.opts.recover) return this.decode<T>(sent.response);
    try {
      return await this.decode<T>(sent.response);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status === 401 || !(await this.recoverable(err, sent.accessToken))) throw err;
      return this.decode<T>((await this.send(method, path, options, auth)).response);
    }
  }

  /** `ApiClientOptions.recover`; never rejects. */
  private async recoverable(error: ApiError, accessToken: string | null): Promise<boolean> {
    try {
      return (await this.opts.recover?.(error, accessToken)) === true;
    } catch {
      return false;
    }
  }

  /** Single-flight refresh. Resolves false when the session is gone. */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const { refreshToken } = await this.tokens.get();
    if (!refreshToken && !this.opts.cookieRefresh) return false;
    try {
      const { response: res } = await this.send('POST', '/auth/refresh', { body: refreshToken ? { refreshToken } : {} }, false);
      if (!res.ok) {
        await this.tokens.clear();
        return false;
      }
      const data = (await res.json()) as RefreshResponse;
      await this.storeTokens(data);
      return true;
    } catch {
      return false;
    }
  }

  /** Sends one request; also returns the access token it carried (null without one). */
  private async send(
    method: string,
    path: string,
    options: RequestOptions,
    auth: boolean,
  ): Promise<{ response: Response; accessToken: string | null }> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (this.opts.cookieRefresh) headers['x-client'] = 'web';
    const accessToken = auth ? (await this.tokens.get()).accessToken : null;
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    const response = await this.fetchImpl(this.url(path, options.query), {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: this.opts.cookieRefresh ? 'include' : undefined,
      ...(options.keepalive ? { keepalive: true } : {}),
    });
    return { response, accessToken };
  }

  private async decode<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const err = errorEnvelope(data);
      throw new ApiError(res.status, err.code ?? 'http_error', err.message ?? `HTTP ${res.status}`, err.details, data);
    }
    return data as T;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The `{ error: { code, message, details } }` envelope of an error body, keeping only well-typed fields. */
function errorEnvelope(data: unknown): { code?: string; message?: string; details?: unknown } {
  const error = isRecord(data) ? data.error : undefined;
  if (!isRecord(error)) return {};
  return {
    code: typeof error.code === 'string' && error.code ? error.code : undefined,
    message: typeof error.message === 'string' && error.message ? error.message : undefined,
    details: error.details,
  };
}
