import { describe, expect, it } from 'vitest';
import { SERVED_IMAGE_WIDTHS } from '@viaucloudy/contracts';
import { ApiError, HttpClient } from './http';
import { IMAGE_WIDTHS, imageUrl, snapImageWidth } from './images';
import { PlaybackApi } from './playback';
import { SystemApi } from './system';

/** A client whose fetch answers every request with `status` and `body` (JSON unless a string). */
function clientAnswering(status: number, body: unknown) {
  const fetchImpl = (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' },
    })) as typeof fetch;
  return new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'web', deviceName: 'Test' }, fetch: fetchImpl });
}

const caught = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

describe('ApiError', () => {
  it('keeps the parsed error envelope as body next to code/message/details', async () => {
    const envelope = { error: { code: 'stream_limit_reached', message: 'Too many streams', details: { maxStreams: 2 } } };
    const err = await caught(clientAnswering(409, envelope).request('POST', '/playback/start', { auth: false }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'stream_limit_reached', message: 'Too many streams', details: { maxStreams: 2 }, body: envelope });
  });

  it('keeps non-envelope bodies (JSON or text) so callers can read them', async () => {
    const json = await caught(clientAnswering(502, { upstream: 'down' }).request('GET', '/x', { auth: false }));
    expect(json).toMatchObject({ status: 502, code: 'http_error', body: { upstream: 'down' } });
    const text = await caught(clientAnswering(502, 'Bad Gateway').request('GET', '/x', { auth: false }));
    expect(text).toMatchObject({ status: 502, code: 'http_error', message: 'HTTP 502', body: 'Bad Gateway' });
  });

  it('never takes a code or message that is not a string from a foreign error body', async () => {
    // e.g. a proxy or another service in front of the API: `{ "error": "Bad Gateway" }`, `{ "error": { "code": 502 } }`.
    const flat = await caught(clientAnswering(502, { error: 'Bad Gateway' }).request('GET', '/x', { auth: false }));
    expect(flat).toMatchObject({ status: 502, code: 'http_error', message: 'HTTP 502', details: undefined, body: { error: 'Bad Gateway' } });
    const numeric = await caught(clientAnswering(502, { error: { code: 502, message: { text: 'x' } } }).request('GET', '/x', { auth: false }));
    expect(numeric).toMatchObject({ code: 'http_error', message: 'HTTP 502' });
    const nul = await caught(clientAnswering(500, null).request('GET', '/x', { auth: false }));
    expect(nul).toMatchObject({ status: 500, code: 'http_error', body: null });
  });
});

describe('SystemApi.health', () => {
  const degraded = { status: 'degraded', version: '0.1.0', uptimeSeconds: 12, database: 'error' };

  it('resolves with the HealthStatus while the server reports itself degraded (503)', async () => {
    expect(await new SystemApi(clientAnswering(503, degraded)).health()).toEqual(degraded);
    expect(await new SystemApi(clientAnswering(200, { ...degraded, status: 'ok', database: 'ok' })).health()).toMatchObject({ status: 'ok' });
  });

  it('still rejects for a 503 that is not a health report, and for other statuses', async () => {
    expect(await caught(new SystemApi(clientAnswering(503, 'Service Unavailable')).health())).toMatchObject({ status: 503 });
    expect(await caught(new SystemApi(clientAnswering(503, { error: { code: 'internal_error', message: 'x' } })).health())).toBeInstanceOf(ApiError);
    expect(await caught(new SystemApi(clientAnswering(500, degraded)).health())).toMatchObject({ status: 500 });
    // A contradictory 503 "ok" report is not a degraded health status.
    const okOn503 = await caught(new SystemApi(clientAnswering(503, { ...degraded, status: 'ok', database: 'ok' })).health());
    expect(okOn503).toBeInstanceOf(ApiError);
    expect(okOn503).toMatchObject({ status: 503, body: { status: 'ok' } });
  });
});

describe('images', () => {
  it('uses the server-side width list', () => {
    expect(IMAGE_WIDTHS).toBe(SERVED_IMAGE_WIDTHS);
    expect(snapImageWidth(1)).toBe(92);
    expect(snapImageWidth(300)).toBe(342);
    expect(snapImageWidth(342)).toBe(342);
    expect(snapImageWidth(10_000)).toBe(3840);
    expect(imageUrl('https://watch.example.com/', 'tmdb_abc', 400)).toBe('https://watch.example.com/api/v1/images/tmdb_abc?w=500&format=webp');
    expect(imageUrl('', null, 400)).toBeNull();
  });
});

describe('keepalive', () => {
  it('passes keepalive to fetch only when asked (playback stop from pagehide)', async () => {
    const inits: Array<RequestInit | undefined> = [];
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      inits.push(init);
      return new Response(JSON.stringify({ ok: true, nextEpisode: null }), { status: 200 });
    }) as typeof fetch;
    const http = new HttpClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'web', deviceName: 'Test' }, fetch: fetchImpl });
    const playback = new PlaybackApi(http);
    await playback.stop('s1', { positionMs: 1000 });
    await playback.stop('s1', { positionMs: 2000 }, { keepalive: true });
    await playback.progress('s1', { positionMs: 3000, state: 'paused' }, { keepalive: true });
    expect(inits[0]).not.toHaveProperty('keepalive');
    expect(inits[1]).toMatchObject({ method: 'POST', keepalive: true, body: JSON.stringify({ positionMs: 2000 }) });
    expect(inits[2]).toMatchObject({ keepalive: true });
  });
});
