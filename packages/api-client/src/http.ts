import type { ErrorCode, Platform } from '@viaucloudy/contracts';
import { readAccessTokenIdentity } from './tokenClaims';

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
  /**
   * Called when the refresh after a 401 fails. The stored tokens are cleared only when the server rejected the
   * refresh (`isRefreshRejection`): the user must sign in again. After any other failure (offline, 5xx, 429, another
   * 4xx such as a reverse proxy's 404 while the server restarts) they are kept, and the next refresh may succeed.
   */
  onSessionExpired?: () => void;
  /** Called whenever new tokens are issued (login, refresh, profile switch). */
  onTokens?: (tokens: StoredTokens) => void;
  /**
   * Called when an authenticated request fails with an `ApiError` other than 401, with the access token the request
   * was sent with. Resolve true to send the request **once** more, with the access token stored by then — e.g. after
   * replacing a token the server refused as stale; false (or a rejection) rejects the request with the error. Only
   * answer true for refusals the server gives before changing anything. True is not enough: the request is sent
   * again only as the account it was first sent for, never after this client changed identity (see
   * `HttpClient.request`), and it is not asked when that rule already says no — so never for a request sent without
   * a token, or with one whose account cannot be read: `accessToken` is always a readable token.
   * `createAppClient` (app-core) sets it to `SessionStore.recoverRefusedProfile`.
   */
  recover?: (error: ApiError, accessToken: string) => Promise<boolean>;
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

/** When a request was sent, for the rule on sending it again (see `HttpClient.mayResend`). */
interface SentUnder {
  /** `tokenGeneration` then. */
  generation: number;
  /** The number of the last identity change started then (see `HttpClient.changeIdentity`). */
  changes: number;
}

export class HttpClient {
  readonly baseUrl: string;
  readonly tokens: TokenStore;
  readonly identity: ClientIdentity;
  private readonly fetchImpl: typeof fetch;
  private refreshing: Promise<boolean> | null = null;
  /**
   * Counts the stores and clears other than the single-flight refresh's own (sign-in, profile switch, sign-out,
   * `resyncTokens`), once when one starts and again once it is written: a request that read its token while one was
   * being written never counts as sent under the newer tokens. See `tokenGeneration`.
   */
  private issued = 0;
  /** The last token write queued (see `exclusive`); settles, never rejects. */
  private writes: Promise<unknown> = Promise.resolve();
  /** The number of the last identity change started (`changeIdentity`). */
  private changes = 0;
  /** The identity changes in flight, by number. */
  private readonly changing = new Set<number>();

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

  /**
   * Changes whenever tokens are stored (`storeTokens`: sign-in, profile switch, an explicit `auth.refresh()`; and
   * `resyncTokens`) or cleared (`clearTokens`: sign-out): a request sent under another generation may have been sent
   * for another account or profile than the stored tokens, and is never sent again (see `request`). The transparent
   * refresh (`refresh`) keeps it: its token continues the same sign-in. It does not change when a `changeIdentity`
   * starts (one that fails stores nothing and changes nothing), but the rule for sending a request again counts such
   * a change from the moment it starts (see `changeIdentity`).
   */
  get tokenGeneration(): number {
    return this.issued;
  }

  /**
   * Runs `change` — a sign-in, sign-out or profile selection made by this client, from before it sends its request
   * until it has stored or cleared its tokens (or dropped them) — as an identity change. While it is in flight, a
   * request sent before it started is not sent again, and its 401 is neither refreshed nor reported (as once other
   * tokens are stored or cleared): the server may serve the new identity already, and a token refreshed now would
   * carry it. Once it has settled, `tokenGeneration` decides alone: a change that stored or cleared tokens counts, one
   * that failed and stored nothing (a wrong password or PIN) changed nothing and does not. App-core's `SessionStore`
   * runs its sign-in, sign-up, sign-out and profile selection through it.
   */
  async changeIdentity<T>(change: () => Promise<T>): Promise<T> {
    const id = ++this.changes;
    this.changing.add(id);
    try {
      return await change();
    } finally {
      this.changing.delete(id);
    }
  }

  /**
   * Persist tokens returned by login/register/refresh/profile-select endpoints. They win over the answer of a
   * single-flight refresh still in flight (see `refresh`).
   */
  async storeTokens(tokens: { accessToken: string; refreshToken?: string | null }): Promise<void> {
    this.issued++;
    try {
      await this.exclusive(async () => this.writeTokens(await this.tokens.get(), tokens));
    } finally {
      this.issued++;
    }
  }

  /**
   * For when the server's session may have switched identity without this client storing it — a profile selection
   * whose answer was dropped (app-core's `SessionStore.selectProfile`): the server switched the profile all the same.
   * Replaces the stored access token with a refreshed one (single-flight, after the refresh in flight, whose answer may
   * predate the switch) and counts as storing tokens: `tokenGeneration` changes, so a request sent before, with a
   * token of the profile the session had, is never sent again with the refreshed one. Resolves as `refresh`.
   */
  async resyncTokens(): Promise<boolean> {
    this.issued++;
    try {
      await this.refreshing;
      return await this.refresh();
    } finally {
      this.issued++;
    }
  }

  /** Forget the stored tokens (sign-out); a single-flight refresh still in flight no longer stores its answer. */
  async clearTokens(): Promise<void> {
    this.issued++;
    try {
      await this.exclusive(async () => this.tokens.clear());
    } finally {
      this.issued++;
    }
  }

  /**
   * Runs `write` (a read of the stored tokens and what it writes from it) once the writes queued before it are done,
   * so that none runs while another reads or writes: with a `TokenStore` whose `get` or `set` is async, a write could
   * otherwise be made from a read that another write has outdated meanwhile (e.g. a profile switch putting back the
   * refresh token a late refresh had just rotated). `storeTokens`, `clearTokens` and the refresh storing its answer
   * all write through it.
   */
  private exclusive<T>(write: () => Promise<T>): Promise<T> {
    const run = this.writes.then(write);
    this.writes = run.catch(() => undefined);
    return run;
  }

  /** Stores `tokens` over `current` (the stored tokens; a missing refresh token keeps the current one). */
  private async writeTokens(
    current: StoredTokens,
    tokens: { accessToken: string; refreshToken?: string | null },
  ): Promise<void> {
    const next: StoredTokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? current.refreshToken,
    };
    await this.tokens.set(next);
    this.opts.onTokens?.(next);
  }

  /**
   * Sends a request and decodes its answer (rejects with an `ApiError` for an error status). With `auth` (the
   * default) it carries the stored access token, and is sent again after a 401 with a newer token of the same
   * sign-in, or once more after `recover` resolved true for a refusal — every time only as `mayResend` allows.
   * After a 401 it refreshes the session (single-flight) and is sent once more; when the refresh of another request
   * already replaced the token it was sent with, it is first sent with that replacement, without refreshing (requests
   * sent together with an expired token cost one refresh), and refreshes only if the replacement is refused as well
   * (it may have expired meanwhile too). So it refreshes at most once and is sent at most twice more for 401s; a
   * failed refresh calls `onSessionExpired`. With the one re-send after `recover` (whose run may refresh once more,
   * as app-core's does), a request is sent at most four times and costs at most two refreshes; every re-send follows
   * a refusal the server gives before acting (a 401, or what `recover` answers true for). A 401 that arrives after
   * this client changed identity (other tokens stored or cleared, or a `changeIdentity` started since and still in
   * flight) belongs to the identity it has left: no refresh, no `onSessionExpired`.
   */
  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    if (options.auth === false) return this.decode<T>(await this.send(method, path, options, null));
    // Taken before the token is read (see `issued`).
    const sent: SentUnder = { generation: this.issued, changes: this.changes };
    const original = (await this.tokens.get()).accessToken;
    let sentWith = original;
    let response = await this.send(method, path, options, original);
    let refreshed = false;
    for (let resends = 0; response.status === 401 && !refreshed && resends < 2; resends++) {
      if (this.changedIdentity(sent)) break;
      let next = (await this.tokens.get()).accessToken;
      // Still the token it was refused with: refreshed now. Otherwise another request's refresh replaced it.
      if (next === sentWith) {
        if (!(await this.refresh())) {
          this.opts.onSessionExpired?.();
          break;
        }
        refreshed = true;
        next = (await this.tokens.get()).accessToken;
      }
      if (!this.mayResend(sent, original, next)) break;
      sentWith = next;
      response = await this.send(method, path, options, next);
    }
    if (!this.opts.recover) return this.decode<T>(response);
    try {
      return await this.decode<T>(response);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status === 401) throw err;
      if (!(await this.recoverable(err, sent, original, sentWith))) throw err;
      const next = (await this.tokens.get()).accessToken;
      if (!this.mayResend(sent, original, next)) throw err;
      return this.decode<T>(await this.send(method, path, options, next));
    }
  }

  /**
   * This client changed identity since a request was sent (`sent`): it stored or cleared other tokens (no longer the
   * same `tokenGeneration`: a sign-in, sign-out, profile switch or explicit `auth.refresh()` in between), or a
   * sign-in, sign-out or profile selection started since is still in flight (`changeIdentity`).
   */
  private changedIdentity(sent: SentUnder): boolean {
    if (sent.generation !== this.issued) return true;
    for (const id of this.changing) if (id > sent.changes) return true;
    return false;
  }

  /**
   * The one rule for sending a request again (after the refresh on a 401, or after `recover`): this client has not
   * changed identity since the request was first sent (`changedIdentity`), and `next`, the access token the request
   * would now carry, names the same account (JWT `sub`, decoded locally: never dependent on a request succeeding) as
   * `original`, the one it was first sent with. Fails closed: never when either token is missing or unreadable.
   * Checked right before the second send, with no `await` in between.
   */
  private mayResend(sent: SentUnder, original: string | null, next: string | null): next is string {
    if (this.changedIdentity(sent)) return false;
    const account = readAccessTokenIdentity(original)?.userId;
    return account !== undefined && readAccessTokenIdentity(next)?.userId === account;
  }

  /**
   * `ApiClientOptions.recover`, asked with `refused`, the token the request was last sent with; never rejects. Not
   * asked when the request could not be sent again anyway (`mayResend`): this client changed identity since it was
   * sent, or it was sent without a readable token.
   */
  private async recoverable(error: ApiError, sent: SentUnder, original: string | null, refused: string | null): Promise<boolean> {
    if (!this.mayResend(sent, original, refused)) return false;
    try {
      return (await this.opts.recover?.(error, refused)) === true;
    } catch {
      return false;
    }
  }

  /**
   * Single-flight refresh. Resolves false when it failed; the stored tokens are cleared only when the server rejected
   * it (`isRefreshRejection`), and kept after any other failure (offline, 5xx, 429, another 4xx such as a reverse
   * proxy's 404 or 408 while the server restarts, an answer without tokens). Tokens stored or cleared while it is in
   * flight (a profile switch, a sign-in, a sign-out) are newer than its answer: the server may have handled the refresh
   * first, e.g. before the profile switch, and answered it last. Its access token, or its rejection, is then dropped;
   * a rotated refresh token of the same session is still kept (the one it replaces no longer works). Resolves true
   * then when an access token is stored once the writes started meanwhile are done. This holds for tokens stored or
   * cleared until it stores its answer, also while it reads the store to do so (a `TokenStore` whose `get` is async),
   * and a store that read the tokens before the answer arrived writes over them without undoing the rotated refresh
   * token: every write runs alone (`exclusive`).
   */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const issued = this.issued;
    const { refreshToken } = await this.tokens.get();
    if (!refreshToken && !this.opts.cookieRefresh) return false;
    try {
      const res = await this.send('POST', '/auth/refresh', { body: refreshToken ? { refreshToken } : {} }, null);
      let data: RefreshResponse | null = null;
      let rejected = false;
      try {
        data = refreshResponse(await this.decode<unknown>(res));
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        rejected = isRefreshRejection(err);
      }
      // Read, checked and written while no other write runs (`exclusive`); a store or clear started before the check
      // (it counts in `issued` at once) wins, one started after it is written after this answer.
      const stored = await this.exclusive(async () => {
        const current = await this.tokens.get();
        if (issued !== this.issued) {
          await this.supersededRefresh(refreshToken, data, current);
          return null;
        }
        if (!data) {
          if (rejected) await this.tokens.clear();
          return false;
        }
        await this.writeTokens(current, data);
        return true;
      });
      // Superseded: what is stored once the writes started meanwhile (a sign-out, a sign-in) are done.
      return stored ?? (await this.writtenTokens()).accessToken !== null;
    } catch {
      return false;
    }
  }

  /** A refresh answered after other tokens were stored or cleared (see `refresh`); `current`: the stored tokens. */
  private async supersededRefresh(presented: string | null, data: RefreshResponse | null, current: StoredTokens): Promise<void> {
    if (presented && data?.refreshToken && current.refreshToken === presented) {
      await this.tokens.set({ accessToken: current.accessToken, refreshToken: data.refreshToken });
    }
  }

  /** The stored tokens once the writes queued so far are done. */
  private async writtenTokens(): Promise<StoredTokens> {
    await this.writes;
    return this.tokens.get();
  }

  /** Sends one request with `accessToken` (none when null); `fetch` is called synchronously. */
  private send(method: string, path: string, options: RequestOptions, accessToken: string | null): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (this.opts.cookieRefresh) headers['x-client'] = 'web';
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    return this.fetchImpl(this.url(path, options.query), {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: this.opts.cookieRefresh ? 'include' : undefined,
      ...(options.keepalive ? { keepalive: true } : {}),
    });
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

/**
 * True when the server rejected a refresh: `POST /auth/refresh` answered 401 (refresh token invalid, expired, revoked
 * or reused) or 403 `account_disabled`. The session is over and the user must sign in again. No other failure ends
 * a session: offline, 5xx, 429, or another 4xx (e.g. a reverse proxy's 404 or 408 while the server restarts).
 * Narrows to the statuses it is true for, so an `ApiError` keeps its type where it is false.
 */
export function isRefreshRejection(error: unknown): error is ApiError & { readonly status: 401 | 403 } {
  return error instanceof ApiError && (error.status === 401 || (error.status === 403 && error.code === 'account_disabled'));
}

/** The tokens of a successful refresh answer; null for anything else (e.g. a captive portal's page). */
function refreshResponse(data: unknown): RefreshResponse | null {
  if (!isRecord(data) || typeof data.accessToken !== 'string' || !data.accessToken) return null;
  return { accessToken: data.accessToken, ...(typeof data.refreshToken === 'string' ? { refreshToken: data.refreshToken } : {}) };
}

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
