import type { ApiClient } from '@viaucloudy/api-client';
import { buildCapabilities, PlaybackController, type PlayerEvent } from '@viaucloudy/app-core';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpoVideoAdapter, type VideoPlayerLike } from '../src/player/expoVideoAdapter';

type Listener = (payload: never) => void;

/** A stand-in for expo-video's VideoPlayer (seconds, events, replaceAsync). */
class FakeVideoPlayer implements VideoPlayerLike {
  playing = false;
  status: VideoPlayerLike['status'] = 'idle';
  duration = 0;
  currentTime = 0;
  timeUpdateEventInterval = 1;
  sources: unknown[] = [];
  private listeners = new Map<string, Set<Listener>>();

  play() {
    this.playing = true;
    this.emit('playingChange', { isPlaying: true });
  }
  pause() {
    this.playing = false;
    this.emit('playingChange', { isPlaying: false });
  }
  replaceAsync(source: unknown) {
    this.sources.push(source);
    if (source) this.setStatus('loading');
    return Promise.resolve();
  }
  addListener(event: string, listener: Listener) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
    return { remove: () => set.delete(listener) };
  }
  listenerCount(event: string) {
    return this.listeners.get(event)?.size ?? 0;
  }
  emit(event: string, payload: unknown) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(payload as never);
  }
  setStatus(status: VideoPlayerLike['status'], error?: { message: string }) {
    this.status = status;
    this.emit('statusChange', { status, oldStatus: 'idle', error });
  }
  /** The source finished loading: duration known, ready to play. */
  ready(durationSeconds: number) {
    this.duration = durationSeconds;
    this.emit('sourceLoad', { duration: durationSeconds, videoSource: null, availableVideoTracks: [], availableSubtitleTracks: [], availableAudioTracks: [] });
    this.setStatus('readyToPlay');
  }
}

describe('createExpoVideoAdapter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('loads HLS with the hls content type and seeks to the start position once ready', async () => {
    const player = new FakeVideoPlayer();
    const adapter = createExpoVideoAdapter(player, { metadata: () => ({ title: 'Lanternfall' }) });
    const loading = adapter.load('https://tv.test/api/v1/stream/s1/master.m3u8?token=t', 42_500, 'application/vnd.apple.mpegurl');
    expect(player.sources[0]).toEqual({
      uri: 'https://tv.test/api/v1/stream/s1/master.m3u8?token=t',
      contentType: 'hls',
      metadata: { title: 'Lanternfall' },
    });
    player.ready(120);
    await loading;
    expect(player.currentTime).toBe(42.5);
    expect(adapter.getDurationMs()).toBe(120_000);
    expect(player.timeUpdateEventInterval).toBe(0.5);
  });

  it('plays direct files progressively', async () => {
    const player = new FakeVideoPlayer();
    const adapter = createExpoVideoAdapter(player);
    const loading = adapter.load('https://tv.test/api/v1/stream/s1/file?token=t', 0, 'video/mp4');
    expect(player.sources[0]).toMatchObject({ contentType: 'progressive' });
    player.ready(30);
    await loading;
    expect(player.currentTime).toBe(0);
  });

  it('rejects a load that fails, times out, or is replaced by a newer one', async () => {
    const player = new FakeVideoPlayer();
    const adapter = createExpoVideoAdapter(player, { loadTimeoutMs: 1_000 });

    const failing = adapter.load('https://tv.test/a', 0, 'video/mp4');
    player.setStatus('error', { message: 'Decoder failed' });
    await expect(failing).rejects.toThrow('Decoder failed');

    const slow = adapter.load('https://tv.test/b', 0, 'video/mp4');
    const slowResult = expect(slow).rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(1_001);
    await slowResult;

    const first = adapter.load('https://tv.test/c', 0, 'video/mp4');
    const second = adapter.load('https://tv.test/d', 0, 'video/mp4');
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    player.ready(10);
    await expect(second).resolves.toBeUndefined();
    // Load-time listeners are released.
    expect(player.listenerCount('statusChange')).toBe(0);
  });

  it('turns player events into PlayerEvents (milliseconds) and reports seeks at once', () => {
    const player = new FakeVideoPlayer();
    const adapter = createExpoVideoAdapter(player);
    const events: PlayerEvent[] = [];
    const unsubscribe = adapter.subscribe((event) => events.push(event));

    player.play();
    player.emit('timeUpdate', { currentTime: 12.3456, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
    player.setStatus('loading');
    player.ready(90);
    adapter.pause();
    adapter.seekTo(30_000);
    player.emit('playToEnd', {});

    expect(events).toEqual([
      { type: 'playing' },
      { type: 'timeupdate', positionMs: 12_346 },
      { type: 'buffering', buffering: true },
      { type: 'durationchange', durationMs: 90_000 },
      { type: 'buffering', buffering: false },
      { type: 'paused' },
      { type: 'seeked', positionMs: 30_000 },
      { type: 'ended' },
    ]);
    expect(player.currentTime).toBe(30);
    expect(adapter.isPaused()).toBe(true);

    unsubscribe();
    expect(player.listenerCount('playingChange')).toBe(0);
  });

  it('hands side-loaded subtitles to the screen that draws them, and clears them on unload', () => {
    const player = new FakeVideoPlayer();
    const tracks: unknown[] = [];
    const adapter = createExpoVideoAdapter(player, { onSubtitleTrack: (track) => tracks.push(track) });
    const english = { id: 'sub-en', url: 'https://tv.test/api/v1/stream/s1/subtitles/sub-en.vtt?token=t', language: 'en', label: 'English' };
    adapter.setSubtitleTrack?.(english);
    adapter.setSubtitleTrack?.(null);
    adapter.unload?.();
    expect(tracks).toEqual([english, null, null]);
    // Without a renderer the adapter does not claim to side-load (the controller then asks the server).
    expect(createExpoVideoAdapter(new FakeVideoPlayer()).setSubtitleTrack).toBeUndefined();
  });

  it('browser preview: a source replacing a ready one still resolves its load (web player reports no new status)', async () => {
    /** expo-video's web player: `status` is a setter that announces changes; `canplay` sets readyToPlay. */
    function webLikePlayer() {
      const player = new FakeVideoPlayer();
      let status: VideoPlayerLike['status'] = 'readyToPlay'; // the previous stream was playing
      Object.defineProperty(player, 'status', {
        get: () => status,
        set: (value: VideoPlayerLike['status']) => {
          if (value === status) return;
          status = value;
          player.emit('statusChange', { status: value, oldStatus: 'idle' });
        },
      });
      player.replaceAsync = (source: unknown) => {
        player.sources.push(source);
        return Promise.resolve();
      };
      const canPlay = () => {
        (player as { status: VideoPlayerLike['status'] }).status = 'readyToPlay';
      };
      return { player, canPlay };
    }

    const stuck = webLikePlayer();
    const plain = createExpoVideoAdapter(stuck.player, { loadTimeoutMs: 1_000 });
    const hanging = plain.load('https://tv.test/b', 12_000, 'video/mp4');
    const hangingResult = expect(hanging).rejects.toThrow('took too long');
    stuck.canPlay();
    await vi.advanceTimersByTimeAsync(1_001);
    await hangingResult;

    const web = webLikePlayer();
    const statuses: string[] = [];
    web.player.addListener('statusChange', (({ status }: { status: string }) => statuses.push(status)) as never);
    const adapter = createExpoVideoAdapter(web.player, { markLoadingOnReplace: true });
    const loading = adapter.load('https://tv.test/c', 12_000, 'video/mp4');
    web.canPlay();
    await loading;
    expect(statuses).toEqual(['loading', 'readyToPlay']);
    expect(web.player.currentTime).toBe(12);
  });

  it('releases the stream on unload', async () => {
    const player = new FakeVideoPlayer();
    const adapter = createExpoVideoAdapter(player);
    player.play();
    adapter.unload?.();
    expect(player.playing).toBe(false);
    expect(player.sources.at(-1)).toBeNull();
  });
});

describe('PlaybackController driving the expo-video adapter (Android TV profile)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const info: PlaybackInfo = {
    sessionId: '00000000-0000-4000-8000-000000000001',
    method: 'transcode',
    streamType: 'hls',
    streamUrl: '/api/v1/stream/00000000-0000-4000-8000-000000000001/master.m3u8?token=t1',
    mimeType: 'application/vnd.apple.mpegurl',
    streamToken: 't1',
    mediaFileId: '00000000-0000-4000-8000-000000000002',
    durationMs: 120_000,
    startPositionMs: 15_000,
    quality: '1080p',
    title: { id: '00000000-0000-4000-8000-000000000003', title: 'Lanternfall', type: 'movie', logo: null, backdrop: null },
    episode: null,
    audioTracks: [],
    subtitleTracks: [],
    selectedAudioIndex: null,
    selectedSubtitleId: null,
    markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
    nextEpisode: null,
    heartbeatIntervalMs: 10_000,
  };

  function fakeApi() {
    const calls = {
      start: vi.fn(async (input: unknown) => (void input, info)),
      progress: vi.fn(async () => ({ ok: true as const })),
      stop: vi.fn(async () => ({ ok: true as const, nextEpisode: null })),
      next: vi.fn(async () => null),
      switch: vi.fn(async () => info),
    };
    const api = { playback: calls, absolute: (path: string) => `https://tv.test${path}` } as unknown as ApiClient;
    return { api, calls };
  }

  /** What ExoPlayer does when it runs out of data: "not playing" first, then "loading", then back. */
  async function exoStall(player: FakeVideoPlayer, ms: number) {
    player.playing = false;
    player.emit('playingChange', { isPlaying: false });
    await vi.advanceTimersByTimeAsync(50);
    player.setStatus('loading');
    await vi.advanceTimersByTimeAsync(ms);
    player.setStatus('readyToPlay');
    player.playing = true;
    player.emit('playingChange', { isPlaying: true });
    await vi.advanceTimersByTimeAsync(0);
  }

  async function startedDirectPlay4k() {
    const { api, calls } = fakeApi();
    const direct: PlaybackInfo = {
      ...info,
      method: 'direct_play',
      streamType: 'file',
      streamUrl: '/api/v1/stream/00000000-0000-4000-8000-000000000001/file?token=t1',
      mimeType: 'video/x-matroska',
      quality: '2160p',
    };
    calls.start.mockImplementation(async () => direct);
    calls.switch.mockImplementation(async () => ({ ...info, streamUrl: `${info.streamUrl}&v=1`, quality: '1080p' as const }));
    const player = new FakeVideoPlayer();
    const controller = new PlaybackController({ api, capabilities: buildCapabilities('android_tv') });
    controller.attach(createExpoVideoAdapter(player));
    const started = controller.start({ titleId: info.title.id });
    await vi.advanceTimersByTimeAsync(0);
    player.ready(120);
    await started;
    await vi.advanceTimersByTimeAsync(10_000);
    return { player, controller, calls };
  }

  it('treats ExoPlayer stalls as buffering (not pauses) and lowers a direct-played 4K film to 1080p', async () => {
    const { player, controller, calls } = await startedDirectPlay4k();
    calls.progress.mockClear();
    await exoStall(player, 2_000);
    expect(calls.progress).not.toHaveBeenCalledWith(info.sessionId, expect.objectContaining({ state: 'paused' }));
    expect(controller.getSnapshot().status).toBe('playing');
    await vi.advanceTimersByTimeAsync(20_000);
    await exoStall(player, 2_000);
    await vi.advanceTimersByTimeAsync(20_000);
    await exoStall(player, 2_000);
    expect(calls.switch).toHaveBeenCalledWith(info.sessionId, expect.objectContaining({ maxQuality: '1080p' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(player.sources.at(-1)).toMatchObject({ contentType: 'hls' }); // the converted 1080p stream
    player.ready(120);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().autoQuality).toEqual({ from: '2160p', to: '1080p' });
  });

  it('a pause made by the TV itself (remote key, player stays ready) is still a pause', async () => {
    const { player, controller, calls } = await startedDirectPlay4k();
    player.playing = false;
    player.emit('playingChange', { isPlaying: false });
    await vi.advanceTimersByTimeAsync(400);
    expect(controller.getSnapshot().status).toBe('paused');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.switch).not.toHaveBeenCalled();
    controller.play();
    expect(player.playing).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().status).toBe('playing');
  });

  it('starts with the TV capabilities, loads the absolute stream URL, plays and sends heartbeats', async () => {
    const { api, calls } = fakeApi();
    const player = new FakeVideoPlayer();
    const controller = new PlaybackController({ api, capabilities: buildCapabilities('android_tv') });
    controller.attach(createExpoVideoAdapter(player));

    const started = controller.start({ titleId: info.title.id });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.start).toHaveBeenCalledWith(
      expect.objectContaining({
        titleId: info.title.id,
        capabilities: expect.objectContaining({ platform: 'android_tv', supportsHls: true, maxResolution: { width: 3840, height: 2160 } }),
      }),
    );
    expect(player.sources[0]).toMatchObject({ uri: `https://tv.test${info.streamUrl}`, contentType: 'hls' });

    player.ready(120);
    await started;
    await vi.advanceTimersByTimeAsync(0);
    expect(player.currentTime).toBe(15);
    expect(player.playing).toBe(true);
    expect(controller.getSnapshot().status).toBe('playing');

    player.emit('timeUpdate', { currentTime: 25, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls.progress).toHaveBeenCalledWith(info.sessionId, expect.objectContaining({ state: 'playing' }));

    await controller.stop();
    expect(calls.stop).toHaveBeenCalledWith(info.sessionId, expect.objectContaining({ positionMs: expect.any(Number) }));
  });

  it('switches text subtitles client-side (no switch call, no reload) and shows the profile’s preferred track', async () => {
    const subtitled: PlaybackInfo = {
      ...info,
      subtitleTracks: [
        { id: 'sub-en', kind: 'external', language: 'en', label: 'English', isForced: false, isHearingImpaired: false, url: '/api/v1/stream/s/subtitles/sub-en.vtt?token=t1', requiresBurnIn: false },
        { id: 'e3', kind: 'embedded', language: 'es', label: 'Spanish (image)', isForced: false, isHearingImpaired: false, url: null, requiresBurnIn: true },
      ],
      selectedSubtitleId: 'sub-en',
    };
    const { api, calls } = fakeApi();
    calls.start.mockResolvedValue(subtitled);
    calls.switch.mockResolvedValue({ ...subtitled, selectedSubtitleId: 'e3', streamUrl: `${subtitled.streamUrl}&burn=1` });
    const player = new FakeVideoPlayer();
    const shown: Array<{ id: string; url: string } | null> = [];
    const controller = new PlaybackController({ api, capabilities: buildCapabilities('android_tv') });
    controller.attach(createExpoVideoAdapter(player, { onSubtitleTrack: (track) => shown.push(track) }));

    const started = controller.start({ titleId: info.title.id });
    await vi.advanceTimersByTimeAsync(0);
    player.ready(120);
    await started;
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.at(-1)).toMatchObject({ id: 'sub-en', url: 'https://tv.test/api/v1/stream/s/subtitles/sub-en.vtt?token=t1' });

    await controller.selectSubtitleTrack(null);
    expect(shown.at(-1)).toBeNull();
    await controller.selectSubtitleTrack('sub-en');
    expect(shown.at(-1)).toMatchObject({ id: 'sub-en' });
    expect(calls.switch).not.toHaveBeenCalled();
    expect(player.sources).toHaveLength(1);

    // Image subtitles are burned in by the server: that one goes through the switch endpoint.
    const burning = controller.selectSubtitleTrack('e3');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.switch).toHaveBeenCalledWith(info.sessionId, expect.objectContaining({ subtitle: { kind: 'embedded', id: 'e3' } }));
    player.ready(120);
    await burning;
    expect(shown.at(-1)).toBeNull();
    await controller.stop();
  });

  it('uses the Fire TV and Apple TV profiles as given', () => {
    expect(buildCapabilities('fire_tv').hdr).toContain('dolby_vision');
    expect(buildCapabilities('apple_tv').containers).not.toContain('mkv');
  });
});
