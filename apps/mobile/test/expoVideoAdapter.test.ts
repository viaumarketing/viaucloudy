import type { PlayerEvent } from '@viaucloudy/app-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpoVideoAdapter } from '../src/player/expoVideoAdapter';
import { FakeVideoPlayer } from './fakePlayer';

const HLS = 'application/vnd.apple.mpegurl';

describe('createExpoVideoAdapter', () => {
  let player: FakeVideoPlayer;
  beforeEach(() => {
    player = new FakeVideoPlayer();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the player for regular position updates', () => {
    createExpoVideoAdapter(player);
    expect(player.timeUpdateEventInterval).toBe(0.25);
  });

  it('loads HLS with contentType "hls" and seeks to the start once ready', async () => {
    const adapter = createExpoVideoAdapter(player);
    const loading = adapter.load('https://srv/api/v1/stream/s1/master.m3u8?token=t', 42_000, HLS);
    await Promise.resolve();
    expect(player.sources).toEqual([
      { uri: 'https://srv/api/v1/stream/s1/master.m3u8?token=t', contentType: 'hls' },
    ]);
    player.becomeReady(1800);
    await loading;
    expect(player.seeks).toEqual([42]);
    expect(adapter.getDurationMs()).toBe(1_800_000);
  });

  it('loads files as progressive and does not seek for a start at 0', async () => {
    const adapter = createExpoVideoAdapter(player);
    const loading = adapter.load('https://srv/file?token=t', 0, 'video/mp4');
    player.becomeReady(90);
    await loading;
    expect(player.sources[0]).toEqual({ uri: 'https://srv/file?token=t', contentType: 'progressive' });
    expect(player.seeks).toEqual([]);
  });

  it('rejects the load when the player fails', async () => {
    const adapter = createExpoVideoAdapter(player);
    const loading = adapter.load('https://srv/x', 0, 'video/mp4');
    player.setStatus('error', 'Decoder init failed');
    await expect(loading).rejects.toThrow('Decoder init failed');
  });

  it('rejects a load superseded by a newer one with an AbortError', async () => {
    const adapter = createExpoVideoAdapter(player);
    const first = adapter.load('https://srv/a', 0, HLS);
    const second = adapter.load('https://srv/b', 5000, HLS);
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    player.becomeReady(60);
    await second;
    expect(player.seeks).toEqual([5]);
  });

  it('times out a stream that never becomes ready', async () => {
    vi.useFakeTimers();
    const adapter = createExpoVideoAdapter(player, { loadTimeoutMs: 1000 });
    const loading = adapter.load('https://srv/slow', 0, HLS);
    const assertion = expect(loading).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
  });

  it('maps player events to PlayerEvents', () => {
    const adapter = createExpoVideoAdapter(player);
    const events: PlayerEvent[] = [];
    adapter.subscribe((event) => events.push(event));
    player.play();
    player.setStatus('loading');
    player.duration = 120;
    player.setStatus('readyToPlay');
    player.tick(12.345);
    adapter.pause();
    player.emit('playToEnd');
    player.setStatus('error', 'Network lost');
    expect(events).toEqual([
      { type: 'playing' },
      { type: 'buffering', buffering: true },
      { type: 'buffering', buffering: false },
      { type: 'durationchange', durationMs: 120_000 },
      { type: 'timeupdate', positionMs: 12_345 },
      { type: 'paused' },
      { type: 'ended' },
      { type: 'error', error: expect.objectContaining({ message: 'Network lost' }) },
    ]);
  });

  it('reports a stall (not playing, then loading) as buffering and a pause by the system as a pause', () => {
    vi.useFakeTimers();
    const adapter = createExpoVideoAdapter(player);
    const events: PlayerEvent[] = [];
    adapter.subscribe((event) => events.push(event));
    adapter.play();
    player.setStatus('readyToPlay');
    player.playing = false;
    player.emit('playingChange', { isPlaying: false });
    vi.advanceTimersByTime(50);
    player.setStatus('loading');
    vi.advanceTimersByTime(1_000);
    player.setStatus('readyToPlay');
    player.playing = true;
    player.emit('playingChange', { isPlaying: true });
    expect(events.filter((e) => e.type !== 'durationchange')).toEqual([
      { type: 'playing' },
      { type: 'buffering', buffering: true },
      { type: 'buffering', buffering: false },
      { type: 'playing' },
    ]);
    expect(adapter.isPaused()).toBe(false);

    events.length = 0;
    player.playing = false;
    player.emit('playingChange', { isPlaying: false }); // e.g. a headset button, the player stays ready
    vi.advanceTimersByTime(400);
    expect(events).toEqual([{ type: 'paused' }]);
    expect(adapter.isPaused()).toBe(true);
    vi.useRealTimers();
  });

  it('reports seeks right away (expo-video has no "seeked" event)', () => {
    const adapter = createExpoVideoAdapter(player);
    const events: PlayerEvent[] = [];
    adapter.subscribe((event) => events.push(event));
    adapter.seekTo(90_500);
    adapter.seekTo(-10);
    expect(player.seeks).toEqual([90.5, 0]);
    expect(events).toEqual([
      { type: 'seeked', positionMs: 90_500 },
      { type: 'seeked', positionMs: 0 },
    ]);
  });

  it('exposes the player state', () => {
    const adapter = createExpoVideoAdapter(player);
    expect(adapter.isPaused()).toBe(true);
    expect(adapter.getDurationMs()).toBe(0);
    player.duration = Number.NaN;
    expect(adapter.getDurationMs()).toBe(0);
    player.play();
    player.status = 'loading';
    expect(adapter.isPaused()).toBe(false);
    expect(adapter.isBuffering()).toBe(true);
    player.currentTime = 3.2;
    expect(adapter.getPositionMs()).toBe(3200);
  });

  it('removes its native listeners when the last subscriber leaves', () => {
    const adapter = createExpoVideoAdapter(player);
    const off1 = adapter.subscribe(() => undefined);
    const off2 = adapter.subscribe(() => undefined);
    expect(player.listenerCount()).toBe(5);
    off1();
    expect(player.listenerCount()).toBe(5);
    off2();
    expect(player.listenerCount()).toBe(0);
  });

  it('unload pauses, clears the source and cancels a pending load', async () => {
    const adapter = createExpoVideoAdapter(player);
    const loading = adapter.load('https://srv/a', 0, HLS);
    player.play();
    adapter.unload?.();
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(player.playing).toBe(false);
    expect(player.sources[player.sources.length - 1]).toBeNull();
  });

  it('keeps the side-loaded subtitle track for the player screen and clears it on unload', () => {
    const adapter = createExpoVideoAdapter(player);
    const seen: Array<string | null> = [];
    const off = adapter.subscribeSubtitles(() => seen.push(adapter.getSubtitleTrack()?.id ?? null));
    const track = {
      id: 'e3',
      url: 'https://srv/api/v1/stream/s1/subtitles/e3.vtt?token=t',
      language: 'en',
      label: 'English',
    };
    adapter.setSubtitleTrack(track);
    adapter.setSubtitleTrack({ ...track }); // same track again: no change
    expect(adapter.getSubtitleTrack()).toEqual(track);
    adapter.setSubtitleTrack(null);
    adapter.setSubtitleTrack(track);
    adapter.unload?.();
    expect(adapter.getSubtitleTrack()).toBeNull();
    expect(seen).toEqual(['e3', null, 'e3', null]);
    off();
    adapter.setSubtitleTrack(track);
    expect(seen).toHaveLength(4);
  });
});
