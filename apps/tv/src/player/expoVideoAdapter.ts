import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '@viaucloudy/app-core';
import type { VideoPlayerEvents, VideoPlayerStatus, VideoSource } from 'expo-video';

/**
 * The part of expo-video's `VideoPlayer` the adapter uses (structural, so tests drive a fake). Times are
 * seconds on the player, milliseconds on the adapter.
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
  addListener<E extends keyof VideoPlayerEvents>(event: E, listener: VideoPlayerEvents[E]): { remove(): void };
}

export interface ExpoVideoAdapterOptions {
  /** How often the player reports its position (seconds). Default 0.5. */
  timeUpdateInterval?: number;
  /** Fail a load that is not ready in time (ms). Default 60 s: a cold 4K transcode on a NAS can take a while. */
  loadTimeoutMs?: number;
  /** Shown by the system's Now Playing UI (tvOS) / media session. */
  metadata?: () => { title?: string; artist?: string } | undefined;
  /**
   * Text subtitles to draw over the video (the WebVTT side-load of `PlaybackSubtitleTrack.url`, or null for none).
   * With it the controller switches text subtitles client-side; image subtitles still go through the server,
   * which burns them into the stream.
   */
  onSubtitleTrack?: (track: SideloadedSubtitle | null) => void;
  /**
   * Browser preview only: expo-video's web player changes its status on `waiting` / `canplay` alone, so a source
   * that replaces one that was ready never reports `readyToPlay` again (the load would hang). With this set the
   * adapter marks the player `loading` first (`status` is writable on the web player, read-only on devices).
   */
  markLoadingOnReplace?: boolean;
}

const HLS = /mpegurl/i;

class LoadSuperseded extends Error {
  constructor() {
    super('The load was superseded by another one');
    this.name = 'AbortError';
  }
}

const playerError = (message: string | undefined) => new Error(message || 'The video could not be played');

/**
 * `PlayerAdapter` (app-core `PlaybackController`) over an expo-video `VideoPlayer`: ExoPlayer (Media3) on
 * Android TV / Fire TV, AVPlayer on Apple TV, a `<video>` element in the browser preview. HLS gets
 * `contentType: 'hls'` (the server's playlists have no .m3u8-only URL guarantee once tokens are appended),
 * direct-play files `progressive`.
 *
 * Subtitles: expo-video takes no external text tracks, and the server serves text subtitles only as WebVTT
 * side-loads, so `setSubtitleTrack` hands the chosen track to `onSubtitleTrack` (the player screen draws the cues,
 * see player/webvtt.ts). Image subtitles are burned in by the server (switch endpoint).
 */
export function createExpoVideoAdapter(player: VideoPlayerLike, options: ExpoVideoAdapterOptions = {}): PlayerAdapter {
  const listeners = new Set<(event: PlayerEvent) => void>();
  let subscriptions: Array<{ remove(): void }> = [];
  let pending: { reject(error: Error): void } | null = null;
  let reportedDurationMs = 0;
  const loadTimeoutMs = options.loadTimeoutMs ?? 60_000;

  player.timeUpdateEventInterval = options.timeUpdateInterval ?? 0.5;

  const emit = (event: PlayerEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const positionMs = () => {
    const seconds = player.currentTime;
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  };
  const durationMs = () => {
    const seconds = player.duration;
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  };
  const reportDuration = () => {
    const ms = durationMs();
    if (ms > 0 && ms !== reportedDurationMs) {
      reportedDurationMs = ms;
      emit({ type: 'durationchange', durationMs: ms });
    }
  };

  /**
   * Whether the viewer wants the video to play (play() until pause() / the end). ExoPlayer and AVPlayer report
   * "not playing" while they wait for data, often before the status turns to "loading": that is a stall, not a
   * pause. A pause made by the player itself (the remote's play/pause key handled by the system media session)
   * leaves the status "readyToPlay", so a "not playing" is only taken as a pause when the player is not loading.
   */
  let wantsToPlay = false;
  /** Last buffering state reported, so a resume after a stall ends it exactly once. */
  let reportedBuffering = false;
  const setBuffering = (buffering: boolean) => {
    if (buffering === reportedBuffering) return;
    reportedBuffering = buffering;
    emit({ type: 'buffering', buffering });
  };
  let stallCheck: ReturnType<typeof setTimeout> | null = null;
  const clearStallCheck = () => {
    if (stallCheck) clearTimeout(stallCheck);
    stallCheck = null;
  };
  const notPlaying = () => {
    clearStallCheck();
    if (!wantsToPlay) return emit({ type: 'paused' });
    if (player.status === 'loading') return setBuffering(true);
    // The status may follow a moment later: decide once it has.
    stallCheck = setTimeout(() => {
      stallCheck = null;
      if (player.playing || !wantsToPlay) return;
      if (player.status === 'loading') setBuffering(true);
      else {
        wantsToPlay = false;
        emit({ type: 'paused' });
      }
    }, 300);
  };

  const bind = () => {
    subscriptions = [
      player.addListener('playingChange', ({ isPlaying }) => {
        if (!isPlaying) return notPlaying();
        clearStallCheck();
        wantsToPlay = true;
        setBuffering(false);
        emit({ type: 'playing' });
      }),
      player.addListener('statusChange', ({ status, error }) => {
        if (status === 'loading') setBuffering(true);
        else if (status === 'readyToPlay') {
          // Still waiting to resume after a stall: "playing" ends the buffering.
          if (player.playing || !wantsToPlay) setBuffering(false);
          reportDuration();
        } else if (status === 'error') emit({ type: 'error', error: playerError(error?.message) });
      }),
      player.addListener('timeUpdate', ({ currentTime }) =>
        emit({ type: 'timeupdate', positionMs: Math.max(0, Math.round(currentTime * 1000)) }),
      ),
      player.addListener('sourceLoad', ({ duration }) => {
        if (Number.isFinite(duration) && duration > 0) {
          reportedDurationMs = Math.round(duration * 1000);
          emit({ type: 'durationchange', durationMs: reportedDurationMs });
        }
      }),
      player.addListener('playToEnd', () => {
        clearStallCheck();
        wantsToPlay = false;
        emit({ type: 'ended' });
      }),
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
      reportedDurationMs = 0;
      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const loadSubscriptions: Array<{ remove(): void }> = [];
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          for (const subscription of loadSubscriptions) subscription.remove();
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
        // statusChange is a transition, so "readyToPlay" after the replace belongs to the new source;
        // sourceLoad covers a player that was already ready when the new source finished loading.
        loadSubscriptions.push(
          player.addListener('statusChange', ({ status, error }) => {
            if (status === 'readyToPlay') ready();
            else if (status === 'error') finish(playerError(error?.message));
          }),
          player.addListener('sourceLoad', () => {
            if (player.status === 'readyToPlay') ready();
          }),
        );
        const timer = setTimeout(() => finish(new Error('The video took too long to start')), loadTimeoutMs);
        if (options.markLoadingOnReplace && player.status === 'readyToPlay') {
          (player as unknown as { status: VideoPlayerStatus }).status = 'loading';
        }

        const metadata = options.metadata?.();
        const source: VideoSource = {
          uri: url,
          contentType: HLS.test(mimeType) ? 'hls' : 'progressive',
          ...(metadata ? { metadata } : {}),
        };
        player.replaceAsync(source).catch((error: unknown) => finish(error instanceof Error ? error : playerError(String(error))));
      });
    },
    play: () => {
      wantsToPlay = true;
      player.play();
    },
    pause: () => {
      clearStallCheck();
      wantsToPlay = false;
      player.pause();
    },
    seekTo(ms) {
      const target = Math.max(0, ms);
      player.currentTime = target / 1000;
      // expo-video has no "seeked" event: report the new position at once (the controller sends a heartbeat).
      emit({ type: 'seeked', positionMs: Math.round(target) });
    },
    getPositionMs: positionMs,
    getDurationMs: durationMs,
    isPaused: () => !wantsToPlay && !player.playing,
    isBuffering: () => player.status === 'loading' || (wantsToPlay && !player.playing),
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
    ...(options.onSubtitleTrack
      ? {
          setSubtitleTrack: (track: SideloadedSubtitle | null) => options.onSubtitleTrack?.(track),
        }
      : {}),
    unload() {
      cancelPending();
      clearStallCheck();
      wantsToPlay = false;
      options.onSubtitleTrack?.(null);
      player.pause();
      void player.replaceAsync(null).catch(() => undefined);
    },
  };
}
