import { ApiError } from '@viaucloudy/api-client';
import { describe, expect, it } from 'vitest';
import { formatWait, parseRetryAfter, rateLimitMessage, retryAfterSeconds, withRetryAfterDetails } from './rateLimit';

const tooMany = (message: string, retryAfter?: string) => async () =>
  new Response(JSON.stringify({ error: { code: 'rate_limited', message } }), {
    status: 429,
    headers: { 'content-type': 'application/json', ...(retryAfter ? { 'retry-after': retryAfter } : {}) },
  });

describe('rate limits', () => {
  it('copies Retry-After into the error details of a 429 answer', async () => {
    const fetch = withRetryAfterDetails(tooMany('Too many failed sign-in attempts. Try again later.', '720'));
    const response = await fetch('https://watch.example.test/api/v1/auth/login');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('720');
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'rate_limited',
        message: 'Too many failed sign-in attempts. Try again later.',
        details: { retryAfterSeconds: 720 },
      },
    });
  });

  it('leaves other answers, and 429s without the header, untouched', async () => {
    const ok = new Response('{}', { status: 200 });
    await expect(withRetryAfterDetails(async () => ok)('x')).resolves.toBe(ok);
    const plain = await withRetryAfterDetails(tooMany('Too many requests, slow down'))('x');
    await expect(plain.json()).resolves.toEqual({ error: { code: 'rate_limited', message: 'Too many requests, slow down' } });
  });

  it('parses delta-seconds and HTTP dates', () => {
    expect(parseRetryAfter('30')).toBe(30);
    expect(parseRetryAfter('0')).toBeNull();
    expect(parseRetryAfter('Wed, 02 Dec 2026 10:00:00 GMT', Date.parse('2026-12-02T09:58:00Z'))).toBe(120);
    expect(parseRetryAfter('soon')).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
  });

  it('says what was limited and how long to wait', () => {
    const login = new ApiError(429, 'rate_limited', 'Too many failed sign-in attempts. Try again later.', {
      retryAfterSeconds: 700,
    });
    expect(retryAfterSeconds(login)).toBe(700);
    expect(rateLimitMessage(login)).toBe('Too many failed sign-in attempts. Try again in 12 minutes.');

    const dailyPin = new ApiError(
      429,
      'rate_limited',
      'Too many incorrect PIN attempts today. Try again later, or reset the PIN with the account password.',
      { retryAfterSeconds: 20 * 3600 },
    );
    expect(rateLimitMessage(dailyPin)).toBe(
      'Too many incorrect PIN attempts today. Try again in 20 hours, or reset the PIN with the account password.',
    );

    expect(rateLimitMessage(new ApiError(429, 'rate_limited', 'Too many requests, slow down'))).toBe(
      'Too many requests, slow down.',
    );
    expect(
      rateLimitMessage(new ApiError(429, 'rate_limited', 'Too many requests, slow down', { retryAfterSeconds: 30 })),
    ).toBe('Too many requests, slow down. Try again in 1 minute.');
    expect(rateLimitMessage(new ApiError(429, 'rate_limited', 'rate_limited'), 'Too many tries.')).toBe('Too many tries.');
    expect(rateLimitMessage(new ApiError(401, 'invalid_credentials', 'Wrong'))).toBeNull();
    expect(rateLimitMessage(new TypeError('offline'))).toBeNull();
  });

  it('rounds waits up to minutes, then hours', () => {
    expect(formatWait(5)).toBe('1 minute');
    expect(formatWait(61)).toBe('2 minutes');
    expect(formatWait(3600)).toBe('1 hour');
    expect(formatWait(3601)).toBe('2 hours');
  });
});
