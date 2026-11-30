// @vitest-environment jsdom
import { createApiClient } from '@viaucloudy/api-client';
import { PlaybackController, type PlayerEvent } from '@viaucloudy/app-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTvPlayerAdapter } from '../src/player/adapter';
import { prefersNativeHls, type HlsConstructorLike } from '../src/player/hls';

/** A `<video>` whose media methods are scripted (jsdom implements none of them). */
function fakeVideo(options: { nativeHls?: boolean } = {}) {
  const video = document.createElement('video');
  let paused = true;
  Object.defineProperty(video, 'paused', { get: () => paused });
  Object.defineProperty(video, 'duration', { get: () => 120, configurable: true });
  Object.defineProperty(video, 'readyState', { get: () => 4, configurable: true });
  video.canPlayType = vi.fn((type: string) => (/mpegurl/i.test(type) && options.nativeHls ? 'maybe' : '')) as never;
  video.load = vi.fn();
  video.play = vi.fn(async () => {
    paused = false;
    video.dispatchEvent(new Event('playing'));
  });
  video.pause = vi.fn(() => {
    paused = true;
    video.dispatchEvent(new Event('pause'));
  });
  return video;
}

/** hls.js stand-in: records what the attacher did. */
function fakeHls() {
  const instances: Array<{ source?: string; media?: HTMLMediaElement; destroyed: boolean; handlers: Record<string, (e: string, d: unknown) => void> }> = [];
  class Hls {
    static isSupported = () => true;
    static Events = { ERROR: 'hlsError', FRAG_BUFFERED: 'hlsFragBuffered' };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    record = { destroyed: false, handlers: {} as Record<string, (e: string, d: unknown) => void> } as (typeof instances)[number];
    constructor() {
      instances.push(this.record);
    }
    on(event: string, handler: (e: string, d: unknown) => void) {
      this.record.handlers[event] = handler;
    }
    loadSource(url: string) {
      this.record.source = url;
    }
    attachMedia(media: HTMLMediaElement) {
      this.record.media = media;
    }
    startLoad() {}
    recoverMediaError() {}
    destroy() {
      this.record.destroyed = true;
    }
  }
  return { Hls: Hls as unknown as HlsConstructorLike, instances };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('TV player adapter', () => {
  it('plays files directly with the TV’s decoder and seeks once the metadata is there', async () => {
    const video = fakeVideo();
    const adapter = createTvPlayerAdapter(video, { preferNativeHls: false });
    const loading = adapter.load('https://nas/api/v1/stream/1/file?token=t', 5000, 'video/x-matroska');
    expect(video.getAttribute('src')).toBe('https://nas/api/v1/stream/1/file?token=t');
    video.dispatchEvent(new Event('loadedmetadata'));
    await loading;
    expect(video.currentTime).toBe(5);
    expect(adapter.getDurationMs()).toBe(120_000);
  });

  it('plays HLS through hls.js over MSE by default', async () => {
    const { Hls, instances } = fakeHls();
    const video = fakeVideo({ nativeHls: true });
    const adapter = createTvPlayerAdapter(video, { preferNativeHls: false, loadHls: async () => Hls });
    expect(adapter.usesHlsJs).toBe(true);
    const loading = adapter.load('https://nas/master.m3u8?token=t', 0, 'application/vnd.apple.mpegurl');
    await flush();
    expect(instances).toHaveLength(1);
    expect(instances[0]!.source).toBe('https://nas/master.m3u8?token=t');
    expect(instances[0]!.media).toBe(video);
    video.dispatchEvent(new Event('loadedmetadata'));
    await loading;
    adapter.unload?.();
    expect(instances[0]!.destroyed).toBe(true);
  });

  it('hands HLS to the TV’s built-in player when chosen in Settings', async () => {
    const { Hls, instances } = fakeHls();
    const video = fakeVideo({ nativeHls: true });
    const adapter = createTvPlayerAdapter(video, { engine: 'native', loadHls: async () => Hls });
    expect(adapter.usesHlsJs).toBe(false);
    const loading = adapter.load('https://nas/master.m3u8', 0, 'application/vnd.apple.mpegurl');
    expect(video.getAttribute('src')).toBe('https://nas/master.m3u8');
    video.dispatchEvent(new Event('loadedmetadata'));
    await loading;
    expect(instances).toHaveLength(0);
  });

  it('decides the HLS engine from MSE support', () => {
    const yes = { isTypeSupported: () => true };
    const no = { isTypeSupported: () => false };
    expect(prefersNativeHls({ userAgent: 'Tizen 6.5', mediaSource: yes })).toBe(false);
    expect(prefersNativeHls({ userAgent: 'Web0S', mediaSource: no })).toBe(true);
    expect(prefersNativeHls({ userAgent: 'Tizen', mediaSource: null })).toBe(true);
    expect(prefersNativeHls({ userAgent: 'x', mediaSource: yes, engine: 'native' })).toBe(true);
  });

  it('publishes side-loaded subtitles to the screen instead of adding <track> elements', () => {
    const video = fakeVideo();
    const adapter = createTvPlayerAdapter(video, { preferNativeHls: false });
    const seen: Array<string | null> = [];
    adapter.subscribeSubtitle((track) => seen.push(track?.id ?? null));
    adapter.setSubtitleTrack?.({ id: 's1', url: 'https://nas/sub.vtt?token=t', language: 'en', label: 'English' });
    adapter.setSubtitleTrack?.({ id: 's1', url: 'https://nas/sub.vtt?token=t', language: 'en', label: 'English' });
    adapter.setSubtitleTrack?.(null);
    expect(seen).toEqual([null, 's1', null]);
    expect(video.querySelectorAll('track')).toHaveLength(0);
  });

  it('asks the server (heartbeat) before reporting a stream error it may have caused', async () => {
    const video = fakeVideo();
    let release!: () => void;
    const confirm = vi.fn(() => new Promise<void>((r) => (release = r)));
    const adapter = createTvPlayerAdapter(video, { preferNativeHls: false, confirmStreamError: confirm });
    const events: PlayerEvent['type'][] = [];
    adapter.subscribe((e) => events.push(e.type));
    Object.defineProperty(video, 'error', { get: () => ({ code: 2 }), configurable: true });
    video.dispatchEvent(new Event('error'));
    await flush();
    expect(confirm).toHaveBeenCalled();
    expect(events).not.toContain('error');
    release();
    await flush();
    await flush();
    expect(events).toContain('error');
  });
});

describe('PlaybackController with the TV adapter', () => {
  it('starts with the TV capabilities, loads the absolute stream URL, sends heartbeats and stops', async () => {
    const requests: Array<{ method: string; path: string; body: unknown }> = [];
    const info = {
      sessionId: '11111111-1111-4111-8111-111111111111',
      method: 'direct_play',
      streamType: 'file',
      streamUrl: '/api/v1/stream/abc/file?token=t1',
      mimeType: 'video/mp4',
      streamToken: 't1',
      mediaFileId: '22222222-2222-4222-8222-222222222222',
      durationMs: 120_000,
      startPositionMs: 0,
      quality: '1080p',
      title: { id: '33333333-3333-4333-8333-333333333333', title: 'Lanternfall', type: 'movie', logo: null, backdrop: null },
      episode: null,
      audioTracks: [],
      subtitleTracks: [],
      selectedAudioIndex: null,
      selectedSubtitleId: null,
      markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
      nextEpisode: null,
      heartbeatIntervalMs: 10_000,
    };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method: init?.method ?? 'GET', path: url.pathname, body });
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.pathname.endsWith('/playback/start')) return json(info);
      if (url.pathname.endsWith('/progress')) return json({ ok: true });
      if (url.pathname.endsWith('/stop')) return json({ ok: true, nextEpisode: null });
      return new Response('{}', { status: 404 });
    });
    const api = createApiClient({ baseUrl: 'http://nas.local:8080', identity: { platform: 'tizen', deviceName: 'Samsung TV' }, fetch: fetchImpl as never });
    const controller = new PlaybackController({
      api,
      capabilities: { platform: 'tizen', containers: ['mp4', 'mkv'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac', 'ac3'], maxResolution: { width: 3840, height: 2160 }, hdr: ['hdr10'], supportsHls: true, supportsDirectPlay: true },
    });
    const video = fakeVideo();
    const adapter = createTvPlayerAdapter(video, { preferNativeHls: false, confirmStreamError: () => controller.sendHeartbeat() });
    controller.attach(adapter);
    const starting = controller.start({ titleId: info.title.id });
    await vi.waitFor(() => expect(video.getAttribute('src')).toBe('http://nas.local:8080/api/v1/stream/abc/file?token=t1'));
    video.dispatchEvent(new Event('loadedmetadata'));
    await starting;
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe('playing'));
    const start = requests.find((r) => r.path.endsWith('/playback/start'))!;
    expect((start.body as { capabilities: { platform: string } }).capabilities.platform).toBe('tizen');

    controller.pause();
    await vi.waitFor(() => expect(requests.some((r) => r.path.endsWith('/progress'))).toBe(true));
    const beat = requests.find((r) => r.path.endsWith('/progress'))!;
    expect((beat.body as { state: string }).state).toBe('paused');

    await controller.stop();
    expect(requests.some((r) => r.path.endsWith('/stop'))).toBe(true);
  });
});
