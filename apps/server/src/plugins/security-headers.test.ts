import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { createTestContext, testConfig, type TestContext } from '../../test/helpers';
import { buildApp } from '../app';
import { createDb } from '../db/client';
import { BROWSER_CAPS, HLS_ONLY_CAPS, sampleVideo, seedLibrary, seedMovie } from '../modules/playback/test-support';

const JSON_CSP = "default-src 'none'; frame-ancestors 'none'";

describe('baseline security headers', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const get = (url: string, headers: Record<string, string> = {}) => t.app.inject({ method: 'GET', url, headers });

  it('JSON responses (success and errors) are nosniff, no-referrer and never framed', async () => {
    for (const url of ['/api/v1/system/info', '/api/v1/health', '/api/v1/auth/me', '/api/v1/nope']) {
      const res = await get(url);
      expect(res.headers['content-type'], url).toMatch(/^application\/json/);
      expect(res.headers, url).toMatchObject({
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'DENY',
        'content-security-policy': JSON_CSP,
      });
    }
    // Validation errors too.
    const bad = await t.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {} });
    expect(bad.statusCode).toBe(400);
    expect(bad.headers['x-frame-options']).toBe('DENY');
  });

  it('the avatar SVG keeps its own sandboxing CSP', async () => {
    const res = await get('/api/v1/profiles/avatars/avatar-01.svg');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('image/svg+xml');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeUndefined();
  });

  it('the interactive API docs page is not given the JSON policy', async () => {
    const res = await get('/api/docs');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).not.toBe(JSON_CSP);
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('HLS playlists and direct-play files keep working (CORS, ranges, no CSP)', async () => {
    const file = await sampleVideo(t, 'headers.mp4', { durationSec: 4 });
    const lib = await seedLibrary(t, 'movies');
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: file }] });
    const u = await t.createUser();
    const start = async (capabilities: object) =>
      (
        await t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(u.token), payload: { titleId: title.id, capabilities } })
      ).json<PlaybackInfo>();

    const direct = await start(BROWSER_CAPS);
    expect(direct.method).toBe('direct_play');
    const range = await get(direct.streamUrl, { range: 'bytes=0-99' });
    expect(range.statusCode).toBe(206);
    expect(range.headers['content-type']).toBe('video/mp4');
    expect(range.headers['access-control-allow-origin']).toBe('*');
    expect(range.headers['x-content-type-options']).toBe('nosniff');
    expect(range.headers['content-security-policy']).toBeUndefined();
    expect(range.headers['x-frame-options']).toBeUndefined();
    expect(range.rawPayload.length).toBe(100);

    const hls = await start(HLS_ONLY_CAPS);
    const master = await get(hls.streamUrl);
    expect(master.statusCode).toBe(200);
    expect(master.headers['content-type']).toContain('application/vnd.apple.mpegurl');
    expect(master.headers['access-control-allow-origin']).toBe('*');
    expect(master.headers['content-security-policy']).toBeUndefined();
    expect(master.body).toContain('#EXTM3U');
  });
});

describe('baseline security headers never replace a route’s own', () => {
  it('keeps headers a route already set', async () => {
    const config = testConfig();
    const db = createDb(config.databaseUrl, { max: 1 });
    const app = await buildApp({ config, db, jobs: 'inline', logger: false });
    app.get('/__own', async (_request, reply) =>
      reply
        .header('referrer-policy', 'origin')
        .header('x-frame-options', 'SAMEORIGIN')
        .header('content-security-policy', "frame-ancestors 'self'")
        .send({ ok: true }),
    );
    try {
      const res = await app.inject({ method: 'GET', url: '/__own' });
      expect(res.headers).toMatchObject({
        'referrer-policy': 'origin',
        'x-frame-options': 'SAMEORIGIN',
        'content-security-policy': "frame-ancestors 'self'",
        'x-content-type-options': 'nosniff',
      });
    } finally {
      await app.close();
      await db.close();
    }
  });
});
