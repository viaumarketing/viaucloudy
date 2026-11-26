import type { MetadataProvider } from '@viaucloudy/contracts';

/**
 * HTTP plumbing shared by the TMDB / TVDB clients and the image downloader. Everything goes through an
 * injectable `fetch` so tests can serve fixtures and production can swap the transport.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- errors -------------------------------------------------------------------------------------------

export class ProviderError extends Error {
  constructor(
    public readonly provider: MetadataProvider | 'image',
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** 404 from the provider (unknown id). */
export class ProviderNotFoundError extends ProviderError {
  constructor(provider: MetadataProvider | 'image', message: string) {
    super(provider, message, 404);
    this.name = 'ProviderNotFoundError';
  }
}

/** 401/403: the API key / token is wrong or revoked. */
export class ProviderAuthError extends ProviderError {
  constructor(provider: MetadataProvider, message: string, status: number) {
    super(provider, message, status);
    this.name = 'ProviderAuthError';
  }
}

/** No credentials configured for the provider. */
export class ProviderNotConfiguredError extends ProviderError {
  constructor(provider: MetadataProvider) {
    super(provider, `${provider.toUpperCase()} is not configured`);
    this.name = 'ProviderNotConfiguredError';
  }
}

// ---- concurrency ----------------------------------------------------------------------------------------

/** Counting semaphore: at most `limit` tasks run at once, the rest wait FIFO. */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiters.push(resolve));
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

/** Run `fn` over `items` with bounded parallelism, preserving result order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// ---- LRU cache ------------------------------------------------------------------------------------------

/** Small in-memory LRU with per-entry TTL (Map keeps insertion order; re-inserting marks an entry as recent). */
export class LruCache<V> {
  private readonly map = new Map<string, { value: V; expires: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    if (hit.expires <= Date.now()) return undefined;
    this.map.set(key, hit);
    return hit.value;
  }

  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, { value, expires: Date.now() + this.ttlMs });
    while (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value!);
  }

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}

// ---- requester ------------------------------------------------------------------------------------------

export interface RequesterOptions {
  fetch: FetchLike;
  /** Max in-flight requests for this provider. */
  concurrency?: number;
  /** Retries after the first attempt for 429 / 5xx / network errors. */
  maxRetries?: number;
  /** Exponential backoff base (attempt n waits base * 2^n, plus jitter). */
  baseDelayMs?: number;
  /** Upper bound for any single wait, including Retry-After. */
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: Sleep;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/** Parse Retry-After (delta-seconds or HTTP date) into milliseconds. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * Concurrency-limited fetch with retries. Retries 429/5xx (respecting Retry-After) and network failures with
 * exponential backoff. The final response (ok or not) is returned; callers map statuses to errors.
 * The concurrency slot is released while sleeping so a throttled request doesn't block the others.
 */
export class HttpRequester {
  private readonly semaphore: Semaphore;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly timeoutMs: number;
  private readonly sleep: Sleep;

  constructor(private readonly opts: RequesterOptions) {
    this.semaphore = new Semaphore(opts.concurrency ?? 8);
    this.maxRetries = opts.maxRetries ?? 3;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
    this.maxDelayMs = opts.maxDelayMs ?? 30_000;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.sleep = opts.sleep ?? realSleep;
  }

  async send(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const canRetry = attempt < this.maxRetries;
      let res: Response;
      try {
        res = await this.semaphore.run(() => this.opts.fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(this.timeoutMs) }));
      } catch (err) {
        if (!canRetry) throw err;
        await this.sleep(this.backoff(attempt));
        continue;
      }
      if (!RETRYABLE_STATUS.has(res.status) || !canRetry) return res;
      const wait = retryAfterMs(res.headers.get('retry-after')) ?? this.backoff(attempt);
      // Drain the body so the connection can be reused.
      await res.arrayBuffer().catch(() => undefined);
      await this.sleep(Math.min(wait, this.maxDelayMs));
    }
  }

  private backoff(attempt: number): number {
    const exp = this.baseDelayMs * 2 ** attempt;
    return Math.min(this.maxDelayMs, exp + Math.floor(Math.random() * this.baseDelayMs));
  }
}

/** Read a JSON body, tolerating empty bodies. */
export async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Strip credentials that could appear in a URL or message (TMDB v3 keys travel as `api_key=`). */
export function redactSecrets(message: string): string {
  return message.replace(/([?&](?:api_key|apikey|pin|token)=)[^&\s]+/gi, '$1***').replace(/Bearer\s+[\w.~+/=-]+/g, 'Bearer ***');
}

/** Short, credential-free reason for a failed request (timeout, DNS, refused connection ...). */
export function networkErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'request timed out';
    const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause;
    const detail = typeof cause?.code === 'string' ? cause.code : typeof cause?.message === 'string' ? cause.message : err.message;
    return redactSecrets(detail || err.name);
  }
  return 'network error';
}

/**
 * `send` + JSON decoding with every failure mapped to a ProviderError: unreachable host / timeout → "unreachable",
 * a body that is not JSON → "invalid response". HTTP error statuses are returned for the caller to map.
 */
export async function sendJson<T>(
  http: HttpRequester,
  provider: MetadataProvider,
  url: string,
  init: RequestInit,
): Promise<{ res: Response; json: T | undefined; parseError: boolean }> {
  const label = provider.toUpperCase();
  let res: Response;
  try {
    res = await http.send(url, init);
  } catch (err) {
    throw new ProviderError(provider, `${label} is unreachable: ${networkErrorMessage(err)}`);
  }
  try {
    return { res, json: await readJson<T>(res), parseError: false };
  } catch (err) {
    if (err instanceof SyntaxError) return { res, json: undefined, parseError: true };
    throw new ProviderError(provider, `${label} is unreachable: ${networkErrorMessage(err)}`, res.status);
  }
}

/** Build `url?query` skipping undefined/null/empty values. */
export function withQuery(url: string, query: Record<string, string | number | boolean | null | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
}
