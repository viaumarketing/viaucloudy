import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '@viaucloudy/app-core';
import type { VideoPlayerEvents, VideoPlayerStatus, VideoSource } from 'expo-video';

/**
 * The part of expo-video's `VideoPlayer` the adapter uses (a structural type, so tests can drive a fake).
 * Times are seconds on the player, milliseconds on the adapter.
 */
export interface VideoPlayerLike {
  readonly playing: boolean;
  readonly status: VideoPlayerStatus;
  readonly duration: number;
  currentTime: number;
  timeUpdateEventInterval: number;
  play(): void;
  pause(): void;
  replaceAsync(source: VideoSource): Promise<void>;
  addListener<E extends keyof VideoPlayerEvents>(
    event: E,
    listener: VideoPlayerEvents[E],
  ): { remove(): void };
}

export interface ExpoVideoAdapterOptions {
  /** How often the player reports its position (seconds). Default 0.25 (also times the subtitle cues). */
  timeUpdateInterval?: number;
  /** Reject a load that does not become ready in time (ms). Default 45 s (a cold transcode can take a while). */
  loadTimeoutMs?: number;
}

const HLS_MIME = /mpegurl/i;

class LoadSuperseded extends Error {
  constructor() {
    super('The load was superseded');
    this.name = 'AbortError';
  }
}

function playerErrorFrom(message: string | undefined): Error {
  return new Error(message || 'The video could not be played');
}

/** The adapter plus the side-loaded subtitle track, which the player screen draws (`SubtitleOverlay`). */
export interface ExpoVideoAdapter extends PlayerAdapter {
  setSubtitleTrack(track: SideloadedSubtitle | null): void;
  /** The WebVTT track to show (absolute URL with the stream token), or null. */
  getSubtitleTrack(): SideloadedSubtitle | null;
  subscribeSubtitles(listener: () => void): () => void;
}

/**
 * `PlayerAdapter` (app-core `PlaybackController`) over an expo-video `VideoPlayer`: AVPlayer on iOS / iPadOS,
 * ExoPlayer (Media3) on Android, a `<video>` element on the web build. Plays HLS (`contentType: 'hls'`, so
 * AVPlayer exposes the variants even without an `.m3u8` extension) and direct-play files.
 *
 * Text subtitles are side-loaded: expo-video has no API for external text tracks and the server's streams carry
 * none, so the controller hands the WebVTT track to `setSubtitleTrack` (no stream reload) and the player screen
 * renders its cues. Image subtitles are burned in by the server (switch endpoint).
 */
export function createExpoVideoAdapter(
  player: VideoPlayerLike,
  options: ExpoVideoAdapterOptions = {},
): ExpoVideoAdapter {
  const listeners = new Set<(event: PlayerEvent) => void>();
  let subscriptions: Array<{ remove(): void }> = [];
  let pending: { reject(error: Error): void } | null = null;
  let lastDurationMs = 0;
  let subtitle: SideloadedSubtitle | null = null;
  const subtitleListeners = new Set<() => void>();
  const loadTimeoutMs = options.loadTimeoutMs ?? 45_000;

  player.timeUpdateEventInterval = options.timeUpdateInterval ?? 0.25;

  const setSubtitle = (track: SideloadedSubtitle | null) => {
    if (track?.id === subtitle?.id && track?.url === subtitle?.url) return;
    subtitle = track ? { ...track } : null;
    for (const listener of [...subtitleListeners]) listener();
  };

  const emit = (event: PlayerEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const positionMs = () => {
    const seconds = player.currentTime;
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  };
  const durationMs = () => {
    const seconds = player.duration;
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
  };
  const reportDuration = () => {
    const ms = durationMs();
    if (ms > 0 && Math.abs(ms - lastDurationMs) >= 1) {
      lastDurationMs = ms;
      emit({ type: 'durationchange', durationMs: ms });
    }
  };

  const bind = () => {
    subscriptions = [
      player.addListener('playingChange', ({ isPlaying }) =>
        emit({ type: isPlaying ? 'playing' : 'paused' }),
      ),
      player.addListener('statusChange', ({ status, error }) => {
        if (status === 'loading') emit({ type: 'buffering', buffering: true });
        else if (status === 'readyToPlay') {
          emit({ type: 'buffering', buffering: false });
          reportDuration();
        } else if (status === 'error') emit({ type: 'error', error: playerErrorFrom(error?.message) });
      }),
      player.addListener('timeUpdate', ({ currentTime }) =>
        emit({ type: 'timeupdate', positionMs: Math.max(0, Math.round(currentTime * 1000)) }),
      ),
      player.addListener('sourceLoad', ({ duration }) => {
        if (Number.isFinite(duration) && duration > 0) {
          lastDurationMs = duration * 1000;
          emit({ type: 'durationchange', durationMs: lastDurationMs });
        }
      }),
      player.addListener('playToEnd', () => emit({ type: 'ended' })),
    ];
  };

  const cancelPending = () => {
    const current = pending;
    pending = null;
    current?.reject(new LoadSuperseded());
  };

  return {
    load(url, startPositionMs, mimeType) {
      cancelPending();
      lastDurationMs = 0;
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          statusSubscription.remove();
          if (pending === entry) pending = null;
          if (error) reject(error);
          else resolve();
        };
        const entry = { reject: (error: Error) => finish(error) };
        pending = entry;

        const ready = () => {
          if (startPositionMs > 0) player.currentTime = startPositionMs / 1000;
          reportDuration();
          finish();
        };
        // A statusChange event is a transition, so "readyToPlay" seen after the replace belongs to the new
        // source; `sourceLoad` covers players that were already ready when the new source finished loading.
        const subscriptionsForLoad = [
          player.addListener('statusChange', ({ status, error }) => {
            if (status === 'readyToPlay') ready();
            else if (status === 'error') finish(playerErrorFrom(error?.message));
          }),
          player.addListener('sourceLoad', () => {
            if (player.status === 'readyToPlay') ready();
          }),
        ];
        const statusSubscription = { remove: () => subscriptionsForLoad.forEach((sub) => sub.remove()) };
        const timer = setTimeout(() => finish(new Error('The video took too long to start')), loadTimeoutMs);

        const source: VideoSource = {
          uri: url,
          contentType: HLS_MIME.test(mimeType) ? 'hls' : 'progressive',
        };
        player
          .replaceAsync(source)
          .catch((error: unknown) => finish(error instanceof Error ? error : playerErrorFrom(String(error))));
      });
    },
    play: () => player.play(),
    pause: () => player.pause(),
    seekTo(ms) {
      const target = Math.max(0, ms);
      player.currentTime = target / 1000;
      // expo-video has no "seeked" event: report the new position right away (the controller sends a heartbeat).
      emit({ type: 'seeked', positionMs: Math.round(target) });
    },
    getPositionMs: positionMs,
    getDurationMs: durationMs,
    isPaused: () => !player.playing,
    isBuffering: () => player.status === 'loading',
    subscribe(listener) {
      if (listeners.size === 0) bind();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          for (const subscription of subscriptions) subscription.remove();
          subscriptions = [];
        }
      };
    },
    setSubtitleTrack: setSubtitle,
    getSubtitleTrack: () => subtitle,
    subscribeSubtitles(listener) {
      subtitleListeners.add(listener);
      return () => {
        subtitleListeners.delete(listener);
      };
    },
    unload() {
      cancelPending();
      setSubtitle(null);
      player.pause();
      void player.replaceAsync(null).catch(() => undefined);
    },
  };
}
