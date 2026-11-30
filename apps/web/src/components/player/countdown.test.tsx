import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createAppClient,
  PlaybackController,
  type PlayerAdapter,
  type PlayerEvent,
} from '@viaucloudy/app-core';
import type { NextEpisode, PlaybackInfo, StartPlaybackInput } from '@viaucloudy/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { renderApp } from '../../../test/render';
import { countdownElapsed, countdownSeconds, creditsMode } from './countdown';
import { UpNextCard } from './overlays';

const NEXT: NextEpisode = {
  titleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  episodeId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
  seasonNumber: 1,
  episodeNumber: 2,
  name: 'The Second Lantern',
  still: null,
  runtimeMinutes: 24,
  label: 'S1:E2',
};

describe('countdown helpers', () => {
  it('rounds the remaining time up to whole seconds', () => {
    expect(countdownSeconds(10_000)).toBe(10);
    expect(countdownSeconds(9_750)).toBe(10);
    expect(countdownSeconds(9_000)).toBe(9);
    expect(countdownSeconds(1)).toBe(1);
    expect(countdownSeconds(0)).toBe(0);
    expect(countdownSeconds(-500)).toBe(0);
    expect(countdownSeconds(null)).toBeNull();
    expect(countdownSeconds(Number.NaN)).toBeNull();
  });

  it('reports how much of the countdown ran, for the progress bar', () => {
    expect(countdownElapsed(10_000, 10_000)).toBe(0);
    expect(countdownElapsed(2_500, 10_000)).toBe(0.75);
    expect(countdownElapsed(0, 10_000)).toBe(1);
    expect(countdownElapsed(12_000, 10_000)).toBe(0);
    expect(countdownElapsed(null)).toBe(0);
  });

  it('creditsMode picks what the credits / end show', () => {
    const base = { status: 'playing' as const, upNext: null, inCredits: false, nextEpisode: null };
    expect(creditsMode(base)).toBe('none');
    expect(creditsMode({ ...base, inCredits: true, upNext: { episode: NEXT, countdownMs: 8000 } })).toBe('countdown');
    expect(creditsMode({ ...base, inCredits: true, upNext: { episode: NEXT, countdownMs: null } })).toBe('next-button');
    expect(creditsMode({ ...base, inCredits: true, nextEpisode: NEXT })).toBe('next-pill');
    expect(creditsMode({ ...base, inCredits: true })).toBe('skip-credits');
    expect(creditsMode({ ...base, status: 'ended', upNext: { episode: NEXT, countdownMs: null } })).toBe('ended-next');
    expect(creditsMode({ ...base, status: 'ended' })).toBe('ended');
    expect(creditsMode({ ...base, status: 'error', inCredits: true, nextEpisode: NEXT })).toBe('none');
  });
});

describe('UpNextCard', () => {
  it('counts down and offers "Play now" / "Watch credits"', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    const onDismiss = vi.fn();
    renderApp(<UpNextCard upNext={{ episode: NEXT, countdownMs: 6_200 }} onPlay={onPlay} onDismiss={onDismiss} />, {
      me: makeMe(),
    });
    const card = screen.getByRole('region', { name: 'Up next' });
    expect(card).toHaveTextContent('Next episode in 7');
    expect(card).toHaveTextContent('S1:E2 · The Second Lantern');
    await user.click(screen.getByRole('button', { name: 'Play now' }));
    await user.click(screen.getByRole('button', { name: 'Watch credits' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('autoplay off: no countdown, a plain "Play next episode" button', () => {
    renderApp(<UpNextCard upNext={{ episode: NEXT, countdownMs: null }} onPlay={vi.fn()} onDismiss={vi.fn()} />, {
      me: makeMe(),
    });
    expect(screen.getByRole('region', { name: 'Up next' })).not.toHaveTextContent(/in \d/);
    expect(screen.getByRole('button', { name: 'Play next episode' })).toBeInTheDocument();
  });
});

// ---- with the real controller ----------------------------------------------------------------------------------

const SESSION = '55555555-5555-4555-8555-555555555551';
const SESSION2 = '55555555-5555-4555-8555-555555555552';

function info(overrides: Partial<PlaybackInfo> = {}): PlaybackInfo {
  return {
    sessionId: SESSION,
    method: 'direct_play',
    streamType: 'file',
    streamUrl: `/api/v1/stream/${SESSION}/file?token=t`,
    mimeType: 'video/mp4',
    streamToken: 't',
    mediaFileId: '66666666-6666-4666-8666-666666666666',
    durationMs: 60_000,
    startPositionMs: 0,
    quality: '1080p',
    title: { id: NEXT.titleId, title: 'Lantern Keepers', type: 'show', logo: null, backdrop: null },
    episode: {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      titleId: NEXT.titleId,
      seasonNumber: 1,
      episodeNumber: 1,
      name: 'The First Lantern',
      overview: null,
      airDate: null,
      runtimeMinutes: 24,
      still: null,
      available: true,
      progress: null,
      positionMs: null,
      completed: false,
      label: 'S1:E1',
    },
    audioTracks: [],
    subtitleTracks: [],
    selectedAudioIndex: null,
    selectedSubtitleId: null,
    markers: { introStartMs: null, introEndMs: null, creditsStartMs: 50_000 },
    nextEpisode: NEXT,
    heartbeatIntervalMs: 10_000,
    ...overrides,
  };
}

/** A scripted player: the test moves the clock. */
class ScriptedAdapter implements PlayerAdapter {
  position = 0;
  paused = true;
  private listeners = new Set<(e: PlayerEvent) => void>();
  load = vi.fn((_url: string, start: number) => {
    this.position = start;
  });
  play = vi.fn(async () => {
    this.paused = false;
    this.emit({ type: 'playing' });
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.emit({ type: 'paused' });
  });
  seekTo = (ms: number) => {
    this.position = ms;
    this.emit({ type: 'seeked', positionMs: ms });
  };
  getPositionMs = () => this.position;
  getDurationMs = () => 60_000;
  isPaused = () => this.paused;
  isBuffering = () => false;
  subscribe(listener: (e: PlayerEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  tick(ms: number) {
    this.position = ms;
    this.emit({ type: 'timeupdate', positionMs: ms });
  }
  emit(event: PlayerEvent) {
    for (const l of [...this.listeners]) l(event);
  }
}

function setup(autoplayNextEpisode: boolean) {
  const api = new FakeApi()
    .on('POST', '/playback/start', ({ body }) =>
      (body as StartPlaybackInput).episodeId === NEXT.episodeId
        ? info({ sessionId: SESSION2, episode: { ...info().episode!, id: NEXT.episodeId, episodeNumber: 2, label: 'S1:E2' }, nextEpisode: null })
        : info(),
    )
    .on('POST', `/playback/${SESSION}/progress`, () => ({ ok: true }))
    .on('POST', `/playback/${SESSION}/stop`, () => ({ ok: true, nextEpisode: null }))
    .on('POST', `/playback/${SESSION2}/stop`, () => ({ ok: true, nextEpisode: null }))
    .on('GET', `/playback/next/${NEXT.titleId}`, () => NEXT);
  const { api: client } = createAppClient({
    baseUrl: '',
    identity: { platform: 'web', deviceName: 'Test' },
    fetch: api.fetch,
  });
  const adapter = new ScriptedAdapter();
  const controller = new PlaybackController({
    api: client,
    capabilities: { platform: 'web', containers: ['mp4'], videoCodecs: ['h264'], audioCodecs: ['aac'], maxResolution: { width: 1920, height: 1080 }, hdr: [], supportsHls: true, supportsDirectPlay: true },
    autoplayNextEpisode,
  });
  controller.attach(adapter);
  return { api, adapter, controller };
}

describe('the countdown with the playback controller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('counts down at the credits, waits while paused, then plays the next episode', async () => {
    const { api, adapter, controller } = setup(true);
    await controller.start({ titleId: NEXT.titleId, episodeId: info().episode!.id });
    adapter.tick(30_000);
    expect(creditsMode(controller.getSnapshot())).toBe('none');
    adapter.tick(50_500);
    expect(creditsMode(controller.getSnapshot())).toBe('countdown');
    expect(countdownSeconds(controller.getSnapshot().upNext!.countdownMs)).toBe(10);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(countdownSeconds(controller.getSnapshot().upNext!.countdownMs)).toBe(7);

    controller.pause();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(countdownSeconds(controller.getSnapshot().upNext!.countdownMs)).toBe(7);

    controller.play();
    await vi.advanceTimersByTimeAsync(7_250);
    const starts = api.calls.filter((c) => c.path === '/playback/start');
    expect(starts).toHaveLength(2);
    expect(starts[1]!.body).toMatchObject({ episodeId: NEXT.episodeId });
    expect(controller.getSnapshot().info?.episode?.label).toBe('S1:E2');
  });

  it('"Watch credits" cancels the countdown; seeking back before the credits brings it back', async () => {
    const { adapter, controller } = setup(true);
    await controller.start({ titleId: NEXT.titleId, episodeId: info().episode!.id });
    adapter.tick(51_000);
    controller.cancelAutoplay();
    expect(creditsMode(controller.getSnapshot())).toBe('next-pill');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(controller.getSnapshot().info?.episode?.label).toBe('S1:E1');
    adapter.tick(20_000);
    adapter.tick(52_000);
    expect(creditsMode(controller.getSnapshot())).toBe('countdown');
  });

  it('autoplay off (profile setting): a "Next episode" button, no countdown, nothing starts by itself', async () => {
    const { api, adapter, controller } = setup(false);
    await controller.start({ titleId: NEXT.titleId, episodeId: info().episode!.id });
    adapter.tick(55_000);
    expect(creditsMode(controller.getSnapshot())).toBe('next-button');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.calls.filter((c) => c.path === '/playback/start')).toHaveLength(1);
    adapter.emit({ type: 'ended' });
    await vi.advanceTimersByTimeAsync(0);
    expect(creditsMode(controller.getSnapshot())).toBe('ended-next');
  });

  it('a show with no next episode: "Skip credits" jumps to the end', async () => {
    const { adapter, controller } = setup(true);
    await controller.start({ titleId: NEXT.titleId, episodeId: NEXT.episodeId });
    adapter.tick(52_000);
    expect(creditsMode(controller.getSnapshot())).toBe('skip-credits');
    controller.skipCredits();
    expect(adapter.position).toBe(60_000);
  });
});


