import { ApiError } from '@viaucloudy/api-client';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Seconds of a `Retry-After` header (delta-seconds or an HTTP date), or null. */
export function parseRetryAfter(header: string | null | undefined, now = Date.now()): number | null {
  const value = header?.trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return seconds > 0 ? seconds : null;
  }
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  const seconds = Math.ceil((date - now) / 1000);
  return seconds > 0 ? seconds : null;
}

/**
 * Wraps `fetch` for `createAppClient({ fetch })`: a 429 answer's `Retry-After` header is copied into the error
 * body as `error.details.retryAfterSeconds`, so `ApiError.details` (which keeps no headers) can say how long to
 * wait — see `rateLimitMessage`. Other answers pass through untouched. Cross-origin clients (the Tizen / webOS
 * apps) only see the header when the server exposes it (`Access-Control-Expose-Headers`).
 */
export function withRetryAfterDetails(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    if (response.status !== 429) return response;
    const seconds = parseRetryAfter(response.headers.get('retry-after'));
    if (seconds === null) return response;
    let body: unknown;
    try {
      body = await response.clone().json();
    } catch {
      return response;
    }
    if (!isRecord(body) || !isRecord(body.error)) return response;
    const details = isRecord(body.error.details) ? body.error.details : {};
    const next = { ...body, error: { ...body.error, details: { ...details, retryAfterSeconds: seconds } } };
    return new Response(JSON.stringify(next), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

/** How long a 429 asked to wait (`details.retryAfterSeconds`, see `withRetryAfterDetails`), or null. */
export function retryAfterSeconds(err: unknown): number | null {
  if (!(err instanceof ApiError) || !isRecord(err.details)) return null;
  const value = err.details.retryAfterSeconds;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

/** "1 minute", "12 minutes", "3 hours" (rounded up). */
export function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

/**
 * What to show after a 429 `rate_limited`: the server's message (it says what was limited — sign-in attempts,
 * wrong PINs, the daily PIN cap with how to reset it …) and, when the answer said so, how long to wait:
 * "Too many failed sign-in attempts. Try again in 12 minutes." Null for any other error.
 */
export function rateLimitMessage(err: unknown, fallback = 'Too many attempts.'): string | null {
  if (!(err instanceof ApiError) || err.code !== 'rate_limited') return null;
  const own = err.message?.trim();
  const text = own && own !== err.code && !/^HTTP \d+$/.test(own) ? own : fallback;
  const sentence = (value: string) => (/[.!?]$/.test(value) ? value : `${value}.`);
  const seconds = retryAfterSeconds(err);
  if (!seconds) return sentence(text);
  const wait = `Try again in ${formatWait(seconds)}`;
  // The server's "Try again later" becomes the actual wait; otherwise the wait is added.
  return /try again later/i.test(text) ? sentence(text.replace(/try again later/i, wait)) : `${sentence(text)} ${wait}.`;
}
