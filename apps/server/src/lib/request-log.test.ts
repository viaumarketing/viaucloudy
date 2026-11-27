import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../test/helpers';
import { buildApp, type App } from '../app';
import { createDb, type DbHandle } from '../db/client';
import { HLS_ONLY_CAPS, sampleVideo, seedLibrary, seedMovie } from '../modules/playback/test-support';
import { isHealthProbe, redactUrl } from './request-log';

describe('redactUrl', () => {
  it('masks credential-bearing query parameters and keeps everything else', () => {
    expect(redactUrl('/api/v1/stream/abc/master.m3u8?token=eyJhbGci.secret.sig&v=0')).toBe('/api/v1/stream/abc/master.m3u8?token=REDACTED&v=0');
    expect(redactUrl('/x?a=1&Token=t&ACCESS_TOKEN=a&refreshToken=r&api_key=k&password=p&b=2')).toBe(
      '/x?a=1&Token=REDACTED&ACCESS_TOKEN=REDACTED&refreshToken=REDACTED&api_key=REDACTED&password=REDACTED&b=2',
    );
    // Percent-encoded names, repeated parameters, fragments.
    expect(redactUrl('/x?%74oken=t&token=u#frag')).toBe('/x?%74oken=REDACTED&token=REDACTED#frag');
    expect(redactUrl('/x?q=token&tokens=1&flag')).toBe('/x?q=token&tokens=1&flag');
    expect(redactUrl('/plain/path')).toBe('/plain/path');
    expect(redactUrl('/x?%E0%A4%A=1&token=t')).toBe('/x?%E0%A4%A=1&token=REDACTED');
  });

  it('recognises the health probe only', () => {
    expect(isHealthProbe({ method: 'GET', url: '/api/v1/health' }, '/api/v1')).toBe(true);
    expect(isHealthProbe({ method: 'HEAD', url: '/api/v1/health/?x=1' }, '/api/v1')).toBe(true);
    expect(isHealthProbe({ method: 'POST', url: '/api/v1/health' }, '/api/v1')).toBe(false);
    expect(isHealthProbe({ method: 'GET', url: '/api/v1/healthz' }, '/api/v1')).toBe(false);
    expect(isHealthProbe({ method: 'GET', url: '/api/v1/system/info' }, '/api/v1')).toBe(false);
  });
});

describe('request logging (real app, JSON log lines)', () => {
  /** Seeds data and starts sessions; `app` below is a second app on the same database that logs to `lines`. */
  let t: TestContext;
  let app: App;
  let db: DbHandle;
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString('utf8').split('\n')) if (line.trim()) lines.push(JSON.parse(line) as Record<string, unknown>);
      done();
    },
  });

  beforeAll(async () => {
    t = await createTestContext();
    db = createDb(t.config.databaseUrl, { max: 2 });
    app = await buildApp({ config: t.config, db, jobs: 'inline', logger: { level: 'info', stream } });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await db.close();
    await t.close();
  });

  const logged = () => JSON.stringify(lines);
  const incomingUrls = () => lines.filter((l) => l.msg === 'incoming request').map((l) => (l.req as { url: string }).url);

  it('never writes stream tokens into the log (any route, also 404s and errors)', async () => {
    lines.length = 0;
    // Not a stream route (unknown shape) → the root 404 handler, logged at info.
    await app.inject({ method: 'GET', url: '/api/v1/stream/00000000-0000-4000-8000-000000000000/a/b/c?token=SECRET-STREAM-TOKEN' });
    await app.inject({ method: 'GET', url: '/api/v1/no-such-route?token=SECRET-404-TOKEN&x=1' });
    await app.inject({ method: 'GET', url: '/api/v1/system/info?access_token=SECRET-ACCESS' });
    expect(incomingUrls()).toEqual([
      '/api/v1/stream/00000000-0000-4000-8000-000000000000/a/b/c?token=REDACTED',
      '/api/v1/no-such-route?token=REDACTED&x=1',
      '/api/v1/system/info?access_token=REDACTED',
    ]);
    const first = lines.find((l) => l.msg === 'incoming request')!;
    expect(first.req).toMatchObject({ method: 'GET', remoteAddress: '127.0.0.1' });
    expect(lines.filter((l) => l.msg === 'request completed')).toHaveLength(3);
    expect(logged()).not.toMatch(/SECRET-/);
  });

  it('a real media session never puts its stream token into the log', async () => {
    const file = await sampleVideo(t, 'log-clip.mp4', { durationSec: 4 });
    const lib = await seedLibrary(t, 'movies');
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: file }] });
    const u = await t.createUser();
    const start = await t.app.inject({
      method: 'POST',
      url: '/api/v1/playback/start',
      headers: t.bearer(u.token),
      payload: { titleId: title.id, capabilities: HLS_ONLY_CAPS },
    });
    expect(start.statusCode, start.body).toBe(200);
    const info = start.json<PlaybackInfo>();
    lines.length = 0;
    expect((await app.inject({ method: 'GET', url: info.streamUrl })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/index.m3u8?token=${info.streamToken}` })).statusCode).toBe(200);
    // A 404 inside the stream routes (unknown variant) and a 410 after the session ended.
    expect((await app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v9/index.m3u8?token=${info.streamToken}` })).statusCode).toBe(404);
    await t.app.inject({ method: 'POST', url: `/api/v1/playback/${info.sessionId}/stop`, headers: t.bearer(u.token), payload: { positionMs: 0 } });
    expect((await app.inject({ method: 'GET', url: info.streamUrl })).statusCode).toBe(410);
    // Stream routes log at warn level only (players fetch a segment every few seconds), others are redacted.
    await app.inject({ method: 'GET', url: `/api/v1/system/info?token=${info.streamToken}` });
    expect(incomingUrls()).toEqual(['/api/v1/system/info?token=REDACTED']);
    expect(logged()).not.toContain(info.streamToken);
  });

  it('health probes are not logged; their database warning still is', async () => {
    lines.length = 0;
    expect((await app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'HEAD', url: '/api/v1/health' })).statusCode).toBe(200);
    expect(lines).toEqual([]);

    const original = app.db.execute;
    (app.db as { execute: unknown }).execute = async () => {
      throw new Error('connection refused');
    };
    try {
      expect((await app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode).toBe(503);
    } finally {
      (app.db as { execute: unknown }).execute = original;
    }
    expect(lines.map((l) => l.msg)).toEqual(['health check: database unreachable']);

    // Other routes are still logged.
    await app.inject({ method: 'GET', url: '/api/v1/system/info' });
    expect(lines.map((l) => l.msg)).toEqual(['health check: database unreachable', 'incoming request', 'request completed']);
  });
});
