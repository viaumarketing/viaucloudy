import type { PlaybackInfo, StartPlaybackInput } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAdapter } from '../../test/fakeAdapter';
import { apiError, deferred, FakeServer, networkFailure } from '../../test/fakeServer';
import { IDS, makePlaybackInfo } from '../../test/fixtures';
import { BASE_URL } from '../../test/setup';
import { buildCapabilities } from '../capabilities/build';
import { createAppClient } from '../client/createAppClient';
import type { VisibilitySource } from './adapter';
import { PlaybackController, streamIdentity, type PlaybackControllerOptions } from './controller';

const CAPS = buildCapabilities('web');
const flush = () => vi.advanceTimersByTimeAsync(0);

const episode2Info = (): PlaybackInfo =>
  makePlaybackInfo({
    sessionId: IDS.session2,
    streamUrl: `/api/v1/stream/${IDS.session2}/master.m3u8?token=t2&v=0`,
    episode: {
      ...makePlaybackInfo().episode!,
      id: IDS.ep2,
      episodeNumber: 2,
      name: 'The Ice Choir',
      label: 'S1:E2',
    },
    nextEpisode: null,
  });

function playbackServer() {
  const server = new FakeServer()
    .on('POST', '/playback/start', (req) =>
      (req.body as StartPlaybackInput).episodeId === IDS.ep2 ? episode2Info() : makePlaybackInfo(),
    )
    .on('POST', '/playback/:id/progress', { ok: true })
    .on('POST', '/playback/:id/stop', { ok: true, nextEpisode: null })
    .on('GET', '/playback/next/:titleId', makePlaybackInfo().nextEpisode);
  return server;
}

function create(server = playbackServer(), options: Partial<PlaybackControllerOptions> = {}) {
  const { api } = createAppClient({
    baseUrl: BASE_URL,
    identity: { platform: 'web', deviceName: 'Test' },
    fetch: server.fetch,
  });
  const adapter = new FakeAdapter();
  const onSessionEnd = vi.fn();
  const onEpisodeChange = vi.fn();
  const controller = new PlaybackController({
    api,
    capabilities: CAPS,
    onSessionEnd,
    onEpisodeChange,
    ...options,
  });
  return { server, api, adapter, controller, onSessionEnd, onEpisodeChange };
}

async function playing(server = playbackServer(), options: Partial<PlaybackControllerOptions> = {}) {
  const ctx = create(server, options);
  ctx.controller.attach(ctx.adapter);
  await ctx.controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
  return ctx;
}

const progressCalls = (server: FakeServer) => server.calls.filter((c) => c.path.endsWith('/progress'));
const stopCalls = (server: FakeServer) => server.calls.filter((c) => c.path.endsWith('/stop'));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('starting', () => {
  it('starts with the capabilities, loads the absolute stream URL and plays', async () => {
    const { controller, adapter, server } = create();
    controller.attach(adapter);
    const states: string[] = [];
    controller.subscribe(() => states.push(controller.getSnapshot().status));

    await controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    expect(server.callsTo('POST', '/playback/start')[0]!.body).toEqual({
      titleId: IDS.show,
      episodeId: IDS.ep1,
      capabilities: CAPS,
    });
    expect(adapter.loads).toEqual([
      {
        url: `${BASE_URL}/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=0`,
        startPositionMs: 0,
        mimeType: 'application/vnd.apple.mpegurl',
      },
    ]);
    expect(states).toEqual(expect.arrayContaining(['starting', 'loading', 'playing']));
    expect(controller.getSnapshot()).toMatchObject({
      status: 'playing',
      durationMs: 1_800_000,
      selectedAudioIndex: 1,
      selectedSubtitleId: null,
      nextEpisode: { episodeId: IDS.ep2 },
    });
    expect(adapter.subtitles).toEqual([null]);
  });

  it('passes resume / start-over choices to the server and loads at the server’s start position', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/start',
      makePlaybackInfo({ startPositionMs: 125_000 }),
    );
    const { controller, adapter } = create(server);
    controller.attach(adapter);
    await controller.start({
      titleId: IDS.show,
      episodeId: IDS.ep1,
      startPositionMs: 125_000.4,
      subtitle: null,
      maxQuality: '720p',
    });
    expect(server.callsTo('POST', '/playback/start')[0]!.body).toMatchObject({
      startPositionMs: 125_000,
      subtitle: null,
      maxQuality: '720p',
    });
    expect(adapter.loads[0]!.startPositionMs).toBe(125_000);
    expect(controller.getSnapshot().positionMs).toBe(125_000);

    await controller.start({ titleId: IDS.movie, fromBeginning: true });
    expect(server.callsTo('POST', '/playback/start')[1]!.body).toMatchObject({
      titleId: IDS.movie,
      startPositionMs: 0,
    });
    expect(server.callsTo('POST', '/playback/start')[1]!.body).not.toHaveProperty('episodeId');
  });

  it('is a no-op for the title/episode already playing', async () => {
    const { controller, server } = await playing();
    await controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    expect(server.callsTo('POST', '/playback/start')).toHaveLength(1);
  });

  it('stops the previous session (final position) before starting another', async () => {
    const { controller, adapter, server } = await playing();
    adapter.tick(300_000);
    await controller.start({ titleId: IDS.show, episodeId: IDS.ep2 });
    const order = server.calls
      .filter((c) => c.path.endsWith('/stop') || c.path === '/playback/start')
      .map((c) => c.path);
    expect(order).toEqual(['/playback/start', `/playback/${IDS.session1}/stop`, '/playback/start']);
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 300_000 });
  });

  it('loads into an adapter attached after the session started', async () => {
    const { controller, adapter } = create(
      playbackServer().on('POST', '/playback/start', makePlaybackInfo({ startPositionMs: 5_000 })),
    );
    await controller.start({ titleId: IDS.show });
    expect(controller.getSnapshot().status).toBe('loading');
    controller.attach(adapter);
    await flush();
    expect(adapter.loads).toHaveLength(1);
    expect(adapter.loads[0]!.startPositionMs).toBe(5_000);
    expect(controller.getSnapshot().status).toBe('playing');
  });

  it('shows the paused state when autoplay is blocked', async () => {
    const { controller, adapter } = create();
    adapter.rejectPlay = true;
    controller.attach(adapter);
    await controller.start({ titleId: IDS.show });
    expect(controller.getSnapshot().status).toBe('paused');
    controller.play();
    await flush();
    expect(controller.getSnapshot().status).toBe('playing');
  });

  it('releases a session that finished starting after stop()', async () => {
    const start = deferred<unknown>();
    const server = playbackServer().on('POST', '/playback/start', () => start.promise);
    const { controller, adapter } = create(server);
    controller.attach(adapter);
    const starting = controller.start({ titleId: IDS.show });
    await flush();
    await controller.stop();
    start.resolve(makePlaybackInfo({ startPositionMs: 42_000 }));
    await starting;
    await flush();
    expect(stopCalls(server)).toEqual([
      expect.objectContaining({ path: `/playback/${IDS.session1}/stop`, body: { positionMs: 42_000 } }),
    ]);
    expect(adapter.loads).toHaveLength(0);
    expect(controller.getSnapshot().status).toBe('idle');
  });
});

describe('errors', () => {
  it.each([
    [
      apiError(409, 'stream_limit_reached', {
        maxStreams: 2,
        activeSessions: [{ deviceName: 'Living room TV', profileName: 'Pip', titleName: 'Paper Comets' }],
      }),
      'stream_limit_reached',
      false,
    ],
    [apiError(403, 'subscription_required'), 'subscription_required', false],
    [apiError(403, 'content_not_in_plan'), 'content_not_in_plan', false],
    [apiError(403, 'maturity_restricted'), 'maturity_restricted', false],
    [apiError(503, 'transcode_limit_reached'), 'transcode_limit_reached', true],
    [apiError(500, 'transcode_failed'), 'transcode_failed', true],
    [apiError(415, 'unsupported_media'), 'unsupported_media', false],
  ])('maps a failed start (%#) to %s', async (response, code, retryable) => {
    const server = playbackServer().on('POST', '/playback/start', response);
    const { controller } = create(server);
    await controller.start({ titleId: IDS.show });
    expect(controller.getSnapshot()).toMatchObject({ status: 'error', error: { code, retryable } });
  });

  it('describes the stream limit with the plan’s screens and who is watching', async () => {
    const details = {
      maxStreams: 1,
      activeSessions: [{ deviceName: 'Kitchen tablet', profileName: 'Robin', titleName: 'Paper Comets' }],
    };
    const { controller } = create(
      playbackServer().on('POST', '/playback/start', apiError(409, 'stream_limit_reached', details)),
    );
    await controller.start({ titleId: IDS.show });
    expect(controller.getSnapshot().error).toMatchObject({
      streamLimit: details,
      message: expect.stringContaining('1 screen at a time'),
    });
  });

  it('maps an unreachable server to a retryable network error', async () => {
    const { controller } = create(playbackServer().on('POST', '/playback/start', networkFailure));
    await controller.start({ titleId: IDS.show });
    expect(controller.getSnapshot().error).toMatchObject({ code: 'network', retryable: true });
  });

  it('ends the session on a player error and retries at the last position', async () => {
    const { controller, adapter, server } = await playing();
    adapter.tick(600_000);
    adapter.emit({ type: 'error', error: new Error('decode') });
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'player' },
      positionMs: 600_000,
    });
    await flush();
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 600_000 });

    await controller.retry();
    expect(server.callsTo('POST', '/playback/start')[1]!.body).toMatchObject({
      episodeId: IDS.ep1,
      startPositionMs: 600_000,
    });
    expect(controller.getSnapshot().status).toBe('playing');
  });
});

describe('heartbeats', () => {
  it('reports progress every interval and on pause / seek / backgrounding', async () => {
    let hide: (visible: boolean) => void = () => undefined;
    const visibility: VisibilitySource = { subscribe: (listener) => ((hide = listener), () => undefined) };
    const { controller, adapter, server } = await playing();
    controller.bindVisibility(visibility);

    adapter.tick(9_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressCalls(server).map((c) => c.body)).toEqual([{ positionMs: 9_000, state: 'playing' }]);
    expect(progressCalls(server)[0]!.path).toBe(`/playback/${IDS.session1}/progress`);

    adapter.pause();
    await flush();
    adapter.seekTo(400_000);
    await flush();
    hide(false);
    await flush();
    expect(progressCalls(server).map((c) => c.body)).toEqual([
      { positionMs: 9_000, state: 'playing' },
      { positionMs: 9_000, state: 'paused' },
      { positionMs: 400_000, state: 'paused' },
      { positionMs: 400_000, state: 'paused' },
    ]);
    // Paused players keep their stream slot alive.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressCalls(server)).toHaveLength(5);
  });

  it('a heartbeat requested while one is in flight is sent right after it (never dropped)', async () => {
    const slow = deferred<unknown>();
    const server = playbackServer();
    const { adapter } = await playing(server);
    server.once('POST', '/playback/:id/progress', () => slow.promise);
    adapter.tick(9_000);
    await vi.advanceTimersByTimeAsync(10_000); // the periodic heartbeat hangs …
    adapter.pause(); // … while the viewer pauses and seeks
    adapter.seekTo(500_000);
    await flush();
    expect(progressCalls(server)).toHaveLength(1);
    slow.resolve({ ok: true });
    await flush();
    expect(progressCalls(server).map((c) => c.body)).toEqual([
      { positionMs: 9_000, state: 'playing' },
      { positionMs: 500_000, state: 'paused' },
    ]);
  });

  it('a slow heartbeat of the previous session does not hold back the next session’s', async () => {
    const slow = deferred<unknown>();
    const server = playbackServer();
    const { controller } = await playing(server);
    server.once('POST', '/playback/:id/progress', () => slow.promise);
    await vi.advanceTimersByTimeAsync(10_000);
    await controller.playNext();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressCalls(server).map((c) => c.path)).toEqual([
      `/playback/${IDS.session1}/progress`,
      `/playback/${IDS.session2}/progress`,
    ]);
    slow.resolve({ ok: true });
  });

  it('halts on a server stop instruction without calling stop', async () => {
    const server = playbackServer();
    const { controller, adapter, onSessionEnd } = await playing(server);
    server.on('POST', '/playback/:id/progress', { ok: true, stop: { reason: 'killed_by_admin' } });
    adapter.tick(20_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      error: {
        code: 'stream_ended',
        reason: 'killed_by_admin',
        message: expect.stringContaining('administrator'),
      },
    });
    expect(adapter.paused).toBe(true);
    expect(onSessionEnd).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: IDS.session1, positionMs: 20_000 }),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(progressCalls(server)).toHaveLength(1);
    expect(stopCalls(server)).toHaveLength(0);
  });

  it('maps subscription_ended / 410 and ignores network blips', async () => {
    const server = playbackServer();
    const { controller } = await playing(server);
    server.once('POST', '/playback/:id/progress', networkFailure);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getSnapshot().status).toBe('playing');
    server.once('POST', '/playback/:id/progress', apiError(410, 'stream_ended'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(controller.getSnapshot().error).toMatchObject({ code: 'stream_ended' });

    const other = await playing(
      playbackServer().on('POST', '/playback/:id/progress', {
        ok: true,
        stop: { reason: 'subscription_ended' },
      }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(other.controller.getSnapshot().error).toMatchObject({
      code: 'subscription_required',
      retryable: false,
    });
  });
});

describe('stopping', () => {
  it('stop() saves the final position, unloads the player and notifies after the server answered', async () => {
    const stop = deferred<unknown>();
    const server = playbackServer().on('POST', '/playback/:id/stop', () => stop.promise);
    const { controller, adapter, onSessionEnd } = await playing(server);
    adapter.tick(1_234_567);
    const stopping = controller.stop();
    expect(controller.getSnapshot().status).toBe('idle');
    expect(adapter.unloads).toBe(1);
    await flush();
    expect(onSessionEnd).not.toHaveBeenCalled();
    stop.resolve({ ok: true, nextEpisode: null });
    await expect(stopping).resolves.toEqual({ ok: true, nextEpisode: null });
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 1_234_567 });
    expect(onSessionEnd).toHaveBeenCalledWith({
      sessionId: IDS.session1,
      titleId: IDS.show,
      episodeId: IDS.ep1,
      positionMs: 1_234_567,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(progressCalls(server)).toHaveLength(0);
  });

  it('stop({ keepalive: true }) sends the final stop with fetch keepalive (page unloading)', async () => {
    const { controller, adapter, server } = await playing();
    adapter.tick(42_000);
    await controller.stop({ keepalive: true });
    expect(stopCalls(server)).toHaveLength(1);
    expect(stopCalls(server)[0]).toMatchObject({ body: { positionMs: 42_000 }, keepalive: true });
    expect(controller.getSnapshot().status).toBe('idle');
  });

  it('a regular stop() does not use keepalive', async () => {
    const { controller, server } = await playing();
    await controller.stop();
    expect(stopCalls(server)[0]!.keepalive).toBeUndefined();
  });

  it('dispose() also detaches the adapter, and the controller can start again', async () => {
    const { controller, adapter, server } = await playing();
    await controller.dispose();
    expect(adapter.listenerCount).toBe(0);
    controller.attach(adapter);
    await controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    expect(server.callsTo('POST', '/playback/start')).toHaveLength(2);
    expect(controller.getSnapshot().status).toBe('playing');
  });
});

describe('tracks & quality', () => {
  it('reloads at the current position (keeping pause) when the switch returns a new stream', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({
        streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t9&v=1`,
        selectedAudioIndex: 2,
      }),
    );
    const { controller, adapter } = await playing(server);
    adapter.tick(700_000);
    adapter.pause();
    const playsBefore = adapter.playCalls;

    await expect(controller.selectAudioTrack(2)).resolves.toBe(true);
    expect(server.callsTo('POST', `/playback/${IDS.session1}/switch`)[0]!.body).toEqual({
      positionMs: 700_000,
      audioStreamIndex: 2,
    });
    expect(adapter.loads.at(-1)).toMatchObject({
      url: expect.stringContaining('v=1'),
      startPositionMs: 700_000,
    });
    expect(adapter.playCalls).toBe(playsBefore);
    expect(controller.getSnapshot()).toMatchObject({
      selectedAudioIndex: 2,
      switching: false,
      status: 'paused',
    });
  });

  it('does not reload when only the token changed', async () => {
    const fileInfo = makePlaybackInfo({
      method: 'direct_play',
      streamType: 'file',
      streamUrl: `/api/v1/stream/${IDS.session1}/file?token=a`,
      mimeType: 'video/mp4',
    });
    const server = playbackServer()
      .on('POST', '/playback/start', fileInfo)
      .on('POST', '/playback/:id/switch', {
        ...fileInfo,
        streamUrl: `/api/v1/stream/${IDS.session1}/file?token=b`,
        quality: '720p',
      });
    const { controller, adapter } = await playing(server);
    await controller.selectQuality('720p');
    expect(adapter.loads).toHaveLength(1);
    expect(controller.getSnapshot().request?.maxQuality).toBe('720p');
    expect(streamIdentity('/x/file?token=a&v=2')).toBe('/x/file?v=2');
  });

  it('side-loads text subtitles without a server round trip, burn-in goes through the server', async () => {
    const burnIn = makePlaybackInfo({
      streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=1`,
      selectedSubtitleId: 'e5',
    });
    const server = playbackServer().on('POST', '/playback/:id/switch', burnIn);
    const { controller, adapter } = await playing(server);

    await controller.selectSubtitleTrack('sub-en');
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))).toHaveLength(0);
    expect(adapter.subtitles.at(-1)).toEqual({
      id: 'sub-en',
      url: `${BASE_URL}/api/v1/stream/${IDS.session1}/subtitles/sub-en.vtt?token=t1`,
      language: 'en',
      label: 'English',
    });
    expect(controller.getSnapshot().selectedSubtitleId).toBe('sub-en');

    await controller.selectSubtitleTrack('e5');
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))[0]!.body).toMatchObject({
      subtitle: { kind: 'embedded', id: 'e5' },
    });
    expect(adapter.loads).toHaveLength(2);
    expect(adapter.subtitles.at(-1)).toBeNull();

    // Leaving a burned-in track needs a new stream too.
    server.on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({ streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=2` }),
    );
    await controller.selectSubtitleTrack(null);
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))[1]!.body).toMatchObject({ subtitle: null });
    await expect(controller.selectSubtitleTrack('nope')).resolves.toBe(false);
  });

  it('carries a client-side subtitle choice into the next server switch', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({ selectedSubtitleId: 'sub-en', selectedAudioIndex: 2 }),
    );
    const { controller } = await playing(server);
    await controller.selectSubtitleTrack('sub-en');
    await controller.selectAudioTrack(2);
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))[0]!.body).toMatchObject({
      audioStreamIndex: 2,
      subtitle: { kind: 'external', id: 'sub-en' },
    });
  });

  it('keeps a text subtitle picked while an audio switch is in flight', async () => {
    const pending = deferred<unknown>();
    const server = playbackServer().on('POST', '/playback/:id/switch', () => pending.promise);
    const { controller, adapter } = await playing(server);
    const switching = controller.selectAudioTrack(2);
    await flush();
    await controller.selectSubtitleTrack('sub-en'); // side-loaded at once
    pending.resolve(makePlaybackInfo({ selectedAudioIndex: 2, selectedSubtitleId: null }));
    await expect(switching).resolves.toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ selectedAudioIndex: 2, selectedSubtitleId: 'sub-en' });
    expect(adapter.subtitles.at(-1)).toMatchObject({ id: 'sub-en' });

    // …and the next server switch carries it.
    server.on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({ selectedAudioIndex: 1, selectedSubtitleId: 'sub-en' }),
    );
    await controller.selectAudioTrack(1);
    expect(server.calls.filter((c) => c.path.endsWith('/switch')).at(-1)!.body).toMatchObject({
      subtitle: { kind: 'external', id: 'sub-en' },
    });
  });

  it('uses the server for subtitles when the adapter cannot side-load', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({ selectedSubtitleId: 'sub-en' }),
    );
    const ctx = create(server);
    const adapter = new FakeAdapter({ sideload: false });
    ctx.controller.attach(adapter);
    await ctx.controller.start({ titleId: IDS.show });
    await ctx.controller.selectSubtitleTrack('sub-en');
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))[0]!.body).toMatchObject({
      subtitle: { kind: 'external', id: 'sub-en' },
    });
  });

  it('runs overlapping switches one at a time, in order', async () => {
    const first = deferred<unknown>();
    const server = playbackServer()
      .once('POST', '/playback/:id/switch', () => first.promise)
      .on('POST', '/playback/:id/switch', (req) =>
        makePlaybackInfo({
          selectedAudioIndex: (req.body as { audioStreamIndex: number }).audioStreamIndex,
          streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=2`,
        }),
      );
    const { controller, adapter } = await playing(server);
    const a = controller.selectAudioTrack(2);
    const b = controller.selectAudioTrack(1);
    await flush();
    expect(server.calls.filter((c) => c.path.endsWith('/switch'))).toHaveLength(1);
    expect(controller.getSnapshot().switching).toBe(true);

    first.resolve(
      makePlaybackInfo({
        selectedAudioIndex: 2,
        streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=1`,
      }),
    );
    await expect(a).resolves.toBe(true);
    expect(controller.getSnapshot().switching).toBe(true); // the second one is still running
    await expect(b).resolves.toBe(true);
    expect(server.calls.filter((c) => c.path.endsWith('/switch')).map((c) => c.body)).toEqual([
      { positionMs: 0, audioStreamIndex: 2 },
      { positionMs: 0, audioStreamIndex: 1 },
    ]);
    expect(controller.getSnapshot()).toMatchObject({ selectedAudioIndex: 1, switching: false });
    expect(adapter.loads.at(-1)!.url).toContain('v=2');
  });

  it('a refused transcoder keeps the current stream and lets the heartbeat tell whether the session lives', async () => {
    const busy = apiError(503, 'transcode_limit_reached', { maxConcurrent: 2 });
    const server = playbackServer().on('POST', '/playback/:id/switch', busy);
    const { controller, adapter } = await playing(server);
    adapter.tick(300_000);
    await expect(controller.selectQuality('2160p')).resolves.toBe(false);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'playing',
      switching: false,
      switchError: { code: 'transcode_limit_reached', retryable: true },
    });
    expect(progressCalls(server)).toHaveLength(1);
    expect(adapter.loads).toHaveLength(1);

    // The server did end the session this time: the heartbeat's stop instruction halts playback.
    server.on('POST', '/playback/:id/progress', { ok: true, stop: { reason: 'transcode_limit_reached' } });
    await controller.selectQuality('2160p');
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'transcode_limit_reached' },
    });
    expect(stopCalls(server)).toHaveLength(0);
  });

  it('a switch refused for the stream limit ends playback (the server stopped the session)', async () => {
    const server = playbackServer().on('POST', '/playback/:id/switch', apiError(409, 'stream_limit_reached'));
    const { controller } = await playing(server);
    await expect(controller.selectQuality('720p')).resolves.toBe(false);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'stream_limit_reached' },
    });
    expect(stopCalls(server)).toHaveLength(0);
  });

  it('a switch on an ended session shows the error; other failures keep playing', async () => {
    const server = playbackServer()
      .once('POST', '/playback/:id/switch', networkFailure)
      .once('POST', '/playback/:id/switch', apiError(410, 'stream_ended'));
    const { controller } = await playing(server);
    await expect(controller.selectAudioTrack(2)).resolves.toBe(false);
    expect(controller.getSnapshot()).toMatchObject({ status: 'playing', switching: false });
    await expect(controller.selectAudioTrack(2)).resolves.toBe(false);
    expect(controller.getSnapshot()).toMatchObject({ status: 'error', error: { code: 'stream_ended' } });
  });
});

describe('automatic quality step-down', () => {
  const directPlay4k = () =>
    makePlaybackInfo({
      method: 'direct_play',
      streamType: 'file',
      streamUrl: `/api/v1/stream/${IDS.session1}/file?token=a`,
      mimeType: 'video/x-matroska',
      quality: '2160p',
    });
  const transcode1080 = () =>
    makePlaybackInfo({
      streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=b&v=1`,
      quality: '1080p',
    });
  const server4k = () =>
    playbackServer().on('POST', '/playback/start', directPlay4k()).on('POST', '/playback/:id/switch', transcode1080());
  const switches = (server: FakeServer) => server.calls.filter((c) => c.path.endsWith('/switch'));

  async function stall(adapter: FakeAdapter, ms: number) {
    adapter.buffering = true;
    adapter.emit({ type: 'buffering', buffering: true });
    await vi.advanceTimersByTimeAsync(ms);
    adapter.buffering = false;
    adapter.emit({ type: 'buffering', buffering: false });
    await flush();
  }

  it('lowers the quality one step after repeated stalls and reloads the smaller stream', async () => {
    const { controller, adapter, server } = await playing(server4k());
    await vi.advanceTimersByTimeAsync(10_000);
    await stall(adapter, 2_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await stall(adapter, 2_000);
    expect(switches(server)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(20_000);
    await stall(adapter, 2_000);
    expect(switches(server)).toHaveLength(1);
    expect(switches(server)[0]!.body).toMatchObject({ maxQuality: '1080p' });
    expect(adapter.loads.at(-1)?.url).toContain('master.m3u8?token=b');
    expect(controller.getSnapshot()).toMatchObject({
      autoQuality: { from: '2160p', to: '1080p' },
      request: { maxQuality: '1080p' },
    });
  });

  it('lowers the quality during one long stall', async () => {
    const { controller, adapter, server } = await playing(server4k());
    await vi.advanceTimersByTimeAsync(10_000);
    adapter.buffering = true;
    adapter.emit({ type: 'buffering', buffering: true });
    await vi.advanceTimersByTimeAsync(7_000);
    expect(switches(server)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(switches(server)).toHaveLength(1);
    expect(controller.getSnapshot().autoQuality).toEqual({ from: '2160p', to: '1080p' });
  });

  it('does not count buffering right after starting or seeking', async () => {
    const { controller, adapter, server } = await playing(server4k());
    await stall(adapter, 1_000);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(10_000);
      controller.seekTo(60_000 * (i + 1));
      await stall(adapter, 1_000);
    }
    expect(switches(server)).toHaveLength(0);
    expect(controller.getSnapshot().autoQuality).toBeNull();
  });

  it('keeps a quality the viewer picked, and does nothing when turned off or already at the lowest', async () => {
    const picked = await playing(server4k());
    await picked.controller.selectQuality('2160p');
    await vi.advanceTimersByTimeAsync(10_000);
    for (let i = 0; i < 4; i++) await stall(picked.adapter, 9_000);
    expect(switches(picked.server)).toHaveLength(1); // only the viewer's own choice

    const off = await playing(server4k(), { autoQuality: false });
    await vi.advanceTimersByTimeAsync(10_000);
    for (let i = 0; i < 4; i++) await stall(off.adapter, 9_000);
    expect(switches(off.server)).toHaveLength(0);

    const lowest = await playing(playbackServer().on('POST', '/playback/start', makePlaybackInfo({ quality: '480p' })));
    await vi.advanceTimersByTimeAsync(10_000);
    for (let i = 0; i < 4; i++) await stall(lowest.adapter, 9_000);
    expect(switches(lowest.server)).toHaveLength(0);
  });

  it('waits for the new stream before stepping down again', async () => {
    const server = server4k();
    const { adapter } = await playing(server);
    await vi.advanceTimersByTimeAsync(10_000);
    await stall(adapter, 9_000);
    expect(switches(server)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    await stall(adapter, 9_000);
    expect(switches(server)).toHaveLength(1);
  });
});

describe('while a stream loads', () => {
  /** An adapter whose `load()` settles when the test says so, emitting what a real element does meanwhile. */
  class SlowAdapter extends FakeAdapter {
    pending: Array<ReturnType<typeof deferred<void>>> = [];
    override load(url: string, startPositionMs: number, mimeType: string): Promise<void> {
      super.load(url, startPositionMs, mimeType);
      this.position = 0; // the element's clock restarts until the metadata arrived and the seek applied
      const loaded = deferred<void>();
      this.pending.push(loaded);
      return loaded.promise.then(() => {
        this.position = startPositionMs;
      });
    }
  }

  it('ignores the old stream’s events and reports the last known position', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/:id/switch',
      makePlaybackInfo({ streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=1` }),
    );
    const ctx = create(server, { autoplayNextEpisode: false });
    const adapter = new SlowAdapter();
    ctx.controller.attach(adapter);
    const starting = ctx.controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    await flush();
    adapter.pending[0]!.resolve();
    await starting;
    adapter.tick(1_705_000); // inside the credits: up-next is showing
    expect(ctx.controller.getSnapshot().upNext).not.toBeNull();

    const switching = ctx.controller.selectQuality('720p');
    await flush();
    expect(adapter.loads).toHaveLength(2);
    adapter.emit({ type: 'timeupdate', positionMs: 0 });
    adapter.emit({ type: 'paused' });
    expect(ctx.controller.getSnapshot()).toMatchObject({
      positionMs: 1_705_000,
      status: 'playing',
      upNext: { episode: { episodeId: IDS.ep2 }, countdownMs: null },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressCalls(server).at(-1)!.body).toMatchObject({ positionMs: 1_705_000 });

    adapter.pending[1]!.resolve();
    await expect(switching).resolves.toBe(true);
    adapter.tick(1_706_000);
    expect(ctx.controller.getSnapshot().positionMs).toBe(1_706_000);
  });

  it('stopping during the first load saves the start position, not the element’s 0', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/start',
      makePlaybackInfo({ startPositionMs: 420_000 }),
    );
    const ctx = create(server);
    const adapter = new SlowAdapter();
    ctx.controller.attach(adapter);
    void ctx.controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    await flush();
    expect(adapter.loads).toHaveLength(1);
    await ctx.controller.stop();
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 420_000 });
  });

  it('a player that throws once released (unmounting native player) still stops cleanly', async () => {
    const { controller, adapter, server } = await playing();
    adapter.tick(42_000);
    adapter.pause = () => {
      throw new Error('NativeSharedObjectNotFoundException');
    };
    adapter.unload = () => {
      throw new Error('NativeSharedObjectNotFoundException');
    };
    await controller.stop();
    expect(controller.getSnapshot().status).toBe('idle');
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 42_000 });
  });
});

describe('markers, next episode & autoplay', () => {
  it('offers skip intro inside the intro markers', async () => {
    const { controller, adapter } = await playing();
    adapter.tick(29_000);
    expect(controller.getSnapshot().canSkipIntro).toBe(false);
    adapter.tick(45_000);
    expect(controller.getSnapshot().canSkipIntro).toBe(true);
    controller.skipIntro();
    expect(adapter.seeks).toEqual([90_000]);
    expect(controller.getSnapshot()).toMatchObject({ canSkipIntro: false, positionMs: 90_000 });
  });

  it('prefetches the next episode near the credits, counts down and autoplays it', async () => {
    const { controller, adapter, server, onEpisodeChange } = await playing();
    adapter.tick(1_600_000);
    expect(server.calls.filter((c) => c.path.startsWith('/playback/next'))).toHaveLength(0);
    adapter.tick(1_671_000); // 30 s before the credits marker
    adapter.tick(1_672_000);
    await flush();
    const next = server.calls.filter((c) => c.path.startsWith('/playback/next'));
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ path: `/playback/next/${IDS.show}`, query: { episodeId: IDS.ep1 } });

    adapter.tick(1_700_000);
    expect(controller.getSnapshot()).toMatchObject({
      inCredits: true,
      upNext: { episode: { episodeId: IDS.ep2 }, countdownMs: 10_000 },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(controller.getSnapshot().upNext?.countdownMs).toBe(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await flush();
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 1_700_000 });
    expect(server.callsTo('POST', '/playback/start')[1]!.body).toMatchObject({
      titleId: IDS.show,
      episodeId: IDS.ep2,
    });
    expect(onEpisodeChange).toHaveBeenCalledWith(expect.objectContaining({ episodeId: IDS.ep2 }));
    expect(controller.getSnapshot()).toMatchObject({
      status: 'playing',
      info: { sessionId: IDS.session2 },
      upNext: null,
      nextEpisode: null,
    });
  });

  it('the countdown waits while paused', async () => {
    const { controller, adapter } = await playing();
    adapter.tick(1_700_000);
    adapter.pause();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(controller.getSnapshot().upNext?.countdownMs).toBe(10_000);
    void adapter.play();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(controller.getSnapshot().upNext?.countdownMs).toBe(8_000);
  });

  it('without autoplay shows a "Next episode" button and stops at the end', async () => {
    const server = playbackServer();
    const { controller, adapter } = await playing(server, { autoplayNextEpisode: false });
    adapter.tick(1_750_000);
    expect(controller.getSnapshot().upNext).toMatchObject({ countdownMs: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.callsTo('POST', '/playback/start')).toHaveLength(1);

    adapter.emit({ type: 'ended' });
    await flush();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'ended',
      positionMs: 1_800_000,
      upNext: { episode: { episodeId: IDS.ep2 }, countdownMs: null },
    });
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 1_800_000 });

    await controller.playNext();
    expect(server.callsTo('POST', '/playback/start')[1]!.body).toMatchObject({ episodeId: IDS.ep2 });
  });

  it('"Watch credits" dismisses up-next until seeking back before the credits', async () => {
    const { controller, adapter, server } = await playing();
    adapter.tick(1_710_000);
    controller.cancelAutoplay();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(controller.getSnapshot().upNext).toBeNull();
    expect(server.callsTo('POST', '/playback/start')).toHaveLength(1);

    adapter.tick(1_720_000);
    expect(controller.getSnapshot().upNext).toBeNull();
    adapter.seekTo(1_000_000);
    adapter.tick(1_705_000);
    expect(controller.getSnapshot().upNext).toMatchObject({ countdownMs: 10_000 });
  });

  it('ending with autoplay goes straight to the next episode', async () => {
    const { controller, adapter, server } = await playing(playbackServer(), { autoplayCountdownMs: 60_000 });
    adapter.tick(1_790_000);
    adapter.emit({ type: 'ended' });
    await flush();
    expect(stopCalls(server)[0]!.body).toEqual({ positionMs: 1_800_000 });
    expect(controller.getSnapshot().info?.sessionId).toBe(IDS.session2);
  });

  it('uses the last seconds as the credits when there is no marker, and drops up-next when there is no next episode', async () => {
    const server = playbackServer()
      .on(
        'POST',
        '/playback/start',
        makePlaybackInfo({ markers: { introStartMs: null, introEndMs: null, creditsStartMs: null } }),
      )
      .on('GET', '/playback/next/:titleId', null);
    const { controller, adapter } = await playing(server);
    adapter.tick(1_779_000);
    expect(controller.getSnapshot().inCredits).toBe(false);
    await flush();
    adapter.tick(1_781_000);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ inCredits: true, nextEpisode: null, upNext: null });
    controller.skipCredits();
    expect(adapter.seeks.at(-1)).toBe(1_800_000);
  });

  it('movies have no up-next', async () => {
    const server = playbackServer().on(
      'POST',
      '/playback/start',
      makePlaybackInfo({
        episode: null,
        nextEpisode: null,
        markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
      }),
    );
    const { controller, adapter } = await playing(server);
    adapter.tick(1_799_000);
    expect(controller.getSnapshot()).toMatchObject({ inCredits: false, upNext: null });
    expect(server.calls.some((c) => c.path.startsWith('/playback/next'))).toBe(false);
  });
});

describe('coming soon', () => {
  it('a scheduled title is refused with its date, and offers no retry', async () => {
    const { mapPlaybackError } = await import('./errors');
    const server = playbackServer().on(
      'POST',
      '/playback/start',
      apiError(403, 'coming_soon', { availableFrom: '2026-12-12T15:00:00.000Z' }, 'Coming soon: available on December 12, 2026.'),
    );
    const { controller, adapter } = create(server);
    controller.attach(adapter);
    await controller.start({ titleId: IDS.show, episodeId: IDS.ep1 });
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      error: { code: 'coming_soon', retryable: false, message: 'Coming soon: available on December 12, 2026.', availableFrom: '2026-12-12T15:00:00.000Z' },
    });
    expect(mapPlaybackError(new Error('x')).code).toBe('unknown');
  });
});
