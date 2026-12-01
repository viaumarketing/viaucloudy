import type { ApiClient } from '@viaucloudy/api-client';
import { PlaybackController } from '@viaucloudy/app-core';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createExpoVideoAdapter } from '../src/player/expoVideoAdapter';
import { streamLimits } from '../src/lib/playbackPrefs';
import { FakeVideoPlayer } from './fakePlayer';

const info = (over: Partial<PlaybackInfo> = {}): PlaybackInfo => ({
  sessionId: '00000000-0000-4000-8000-000000000001',
  method: 'transcode',
  streamType: 'hls',
  streamUrl: '/api/v1/stream/s1/master.m3u8?token=abc',
  mimeType: 'application/vnd.apple.mpegurl',
  streamToken: 'abc',
  mediaFileId: '00000000-0000-4000-8000-0000000000f1',
  durationMs: 60_000,
  startPositionMs: 12_000,
  quality: '720p',
  title: {
    id: '00000000-0000-4000-8000-0000000000a1',
    title: 'Lanternfall',
    type: 'movie',
    logo: null,
    backdrop: null,
  },
  episode: null,
  audioTracks: [],
  subtitleTracks: [],
  selectedAudioIndex: null,
  selectedSubtitleId: null,
  markers: { introStartMs: null, introEndMs: null, creditsStartMs: null },
  nextEpisode: null,
  heartbeatIntervalMs: 10_000,
  ...over,
});

function fakeApi(playback: PlaybackInfo) {
  const calls: Array<{ method: string; body?: unknown }> = [];
  const api = {
    absolute: (path: string) => `https://watch.example.com${path}`,
    playback: {
      start: vi.fn(async (body: unknown) => {
        calls.push({ method: 'start', body });
        return playback;
      }),
      progress: vi.fn(async (_id: string, body: unknown) => {
        calls.push({ method: 'progress', body });
        return { ok: true };
      }),
      stop: vi.fn(async (_id: string, body: unknown) => {
        calls.push({ method: 'stop', body });
        return { ok: true, nextEpisode: null };
      }),
      switch: vi.fn(async (_id: string, body: unknown) => {
        calls.push({ method: 'switch', body });
        return { ...playback, quality: '480p', streamUrl: '/api/v1/stream/s1/master.m3u8?token=abc&v=2' };
      }),
      next: vi.fn(async () => null),
    },
  };
  return { api: api as unknown as ApiClient, calls };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PlaybackController + expo-video adapter', () => {
  afterEach(() => vi.useRealTimers());

  it('starts with the phone capabilities and the viewer cap, resumes and sends heartbeats', async () => {
    const player = new FakeVideoPlayer();
    const { api, calls } = fakeApi(info());
    const limits = streamLimits({
      settings: { cellularQuality: '720p' },
      onCellular: true,
      planMax: '2160p',
    });
    const controller = new PlaybackController({
      api,
      capabilities: {
        platform: 'ios',
        containers: ['mp4'],
        videoCodecs: ['h264'],
        audioCodecs: ['aac'],
        maxResolution: { width: 1920, height: 1080 },
        supportsHls: true,
        supportsDirectPlay: true,
      },
    });
    controller.attach(createExpoVideoAdapter(player));

    const starting = controller.start({ titleId: info().title.id, maxQuality: limits.maxQuality });
    await flush();
    expect(calls[0]).toMatchObject({
      method: 'start',
      body: { maxQuality: '720p', capabilities: { platform: 'ios' } },
    });
    expect(player.sources[0]).toEqual({
      uri: 'https://watch.example.com/api/v1/stream/s1/master.m3u8?token=abc',
      contentType: 'hls',
    });

    player.becomeReady(60);
    await starting;
    await flush();
    expect(player.seeks).toEqual([12]);
    expect(player.playing).toBe(true);
    expect(controller.getSnapshot().status).toBe('playing');

    player.tick(20);
    expect(controller.getSnapshot().positionMs).toBe(20_000);

    controller.pause();
    await flush();
    expect(
      calls.some((c) => c.method === 'progress' && (c.body as { state: string }).state === 'paused'),
    ).toBe(true);

    await controller.stop();
    expect(calls[calls.length - 1]).toEqual({ method: 'stop', body: { positionMs: 20_000 } });
    expect(player.sources[player.sources.length - 1]).toBeNull();
  });

  it('a quality switch reloads the new stream at the current position', async () => {
    const player = new FakeVideoPlayer();
    const { api, calls } = fakeApi(info({ startPositionMs: 0 }));
    const controller = new PlaybackController({
      api,
      capabilities: {
        platform: 'android',
        containers: ['mp4'],
        videoCodecs: ['h264'],
        audioCodecs: ['aac'],
        maxResolution: { width: 1920, height: 1080 },
        supportsHls: true,
        supportsDirectPlay: true,
      },
    });
    controller.attach(createExpoVideoAdapter(player));
    const starting = controller.start({ titleId: info().title.id });
    await flush();
    player.becomeReady(60);
    await starting;
    player.tick(30);

    const switching = controller.selectQuality('480p');
    await flush();
    expect(calls.find((c) => c.method === 'switch')?.body).toMatchObject({
      maxQuality: '480p',
      positionMs: 30_000,
    });
    expect(player.sources[player.sources.length - 1]).toMatchObject({ uri: expect.stringContaining('v=2') });
    player.becomeReady(60);
    await switching;
    expect(player.seeks[player.seeks.length - 1]).toBe(30);
    expect(controller.getSnapshot().info?.quality).toBe('480p');
    await controller.stop();
  });

  it('a player error ends the session with a retryable player error', async () => {
    const player = new FakeVideoPlayer();
    const { api, calls } = fakeApi(info({ startPositionMs: 0 }));
    const controller = new PlaybackController({
      api,
      capabilities: {
        platform: 'ios',
        containers: ['mp4'],
        videoCodecs: ['h264'],
        audioCodecs: ['aac'],
        maxResolution: { width: 1920, height: 1080 },
        supportsHls: true,
        supportsDirectPlay: true,
      },
    });
    controller.attach(createExpoVideoAdapter(player));
    const starting = controller.start({ titleId: info().title.id });
    await flush();
    player.becomeReady(60);
    await starting;
    player.setStatus('error', 'The network connection was lost.');
    await flush();
    const snapshot = controller.getSnapshot();
    expect(snapshot.status).toBe('error');
    expect(snapshot.error).toMatchObject({ code: 'player', retryable: true });
    expect(calls.some((c) => c.method === 'stop')).toBe(true);
  });

  it('text subtitles are side-loaded (no switch, no reload); the server-selected track shows from the start', async () => {
    const player = new FakeVideoPlayer();
    const subtitleTracks = [
      {
        id: 'e3',
        kind: 'embedded' as const,
        language: 'en',
        label: 'English',
        isForced: false,
        isHearingImpaired: false,
        url: '/api/v1/stream/s1/subtitles/e3.vtt?token=abc',
        requiresBurnIn: false,
      },
      {
        id: 'e4',
        kind: 'embedded' as const,
        language: 'fr',
        label: 'Français',
        isForced: false,
        isHearingImpaired: false,
        url: '/api/v1/stream/s1/subtitles/e4.vtt?token=abc',
        requiresBurnIn: false,
      },
    ];
    const { api, calls } = fakeApi(info({ startPositionMs: 0, subtitleTracks, selectedSubtitleId: 'e3' }));
    const controller = new PlaybackController({
      api,
      capabilities: {
        platform: 'ios',
        containers: ['mp4'],
        videoCodecs: ['h264'],
        audioCodecs: ['aac'],
        maxResolution: { width: 1920, height: 1080 },
        supportsHls: true,
        supportsDirectPlay: true,
      },
    });
    const adapter = createExpoVideoAdapter(player);
    controller.attach(adapter);
    const starting = controller.start({ titleId: info().title.id });
    await flush();
    player.becomeReady(60);
    await starting;
    await flush();
    expect(adapter.getSubtitleTrack()).toMatchObject({
      id: 'e3',
      url: 'https://watch.example.com/api/v1/stream/s1/subtitles/e3.vtt?token=abc',
    });

    const loads = player.sources.length;
    await controller.selectSubtitleTrack('e4');
    expect(adapter.getSubtitleTrack()?.id).toBe('e4');
    await controller.selectSubtitleTrack(null);
    expect(adapter.getSubtitleTrack()).toBeNull();
    expect(calls.some((c) => c.method === 'switch')).toBe(false);
    expect(player.sources.length).toBe(loads);
    expect(controller.getSnapshot().selectedSubtitleId).toBeNull();
    await controller.stop();
  });
});
