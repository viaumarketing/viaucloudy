/**
 * What `PlaybackController` needs from a platform player. Implementations: web/TV-web (`<video>` + hls.js,
 * see `createVideoElementAdapter` in `@viaucloudy/app-core/web`), React Native (expo-video `VideoPlayer`),
 * Apple TV / Android TV (expo-video on react-native-tvos). All positions are milliseconds.
 */
export interface PlayerAdapter {
  /**
   * Load a stream and seek to `startPositionMs` once it can. Does not start playback (the controller calls
   * `play()`). `mimeType` is the server's (`application/vnd.apple.mpegurl`, `video/mp4`, `video/x-matroska` …).
   */
  load(url: string, startPositionMs: number, mimeType: string): void | Promise<void>;
  /** May reject (e.g. browser autoplay policy) — the controller then shows the paused state. */
  play(): void | Promise<void>;
  pause(): void;
  seekTo(positionMs: number): void;
  getPositionMs(): number;
  /** 0 / NaN while unknown. */
  getDurationMs(): number;
  isPaused(): boolean;
  isBuffering(): boolean;
  /** Player events (see `PlayerEvent`). Returns an unsubscribe function. */
  subscribe(listener: (event: PlayerEvent) => void): () => void;
  /**
   * Optional: show a side-loaded WebVTT track (`url` is absolute), or hide subtitles with null. Adapters
   * without it rely on the server (subtitle switches then go through `/playback/{id}/switch`).
   */
  setSubtitleTrack?(track: SideloadedSubtitle | null): void;
  /** Optional: release the stream / decoder (called when the session ends). */
  unload?(): void;
}

export interface SideloadedSubtitle {
  id: string;
  url: string;
  language: string | null;
  label: string;
}

export type PlayerEvent =
  | { type: 'playing' }
  | { type: 'paused' }
  | { type: 'buffering'; buffering: boolean }
  | { type: 'timeupdate'; positionMs: number }
  | { type: 'seeked'; positionMs: number }
  | { type: 'durationchange'; durationMs: number }
  | { type: 'ended' }
  /** A fatal player error (network/decode). Non-fatal hiccups are the adapter's business. */
  | { type: 'error'; error: unknown };

/** Where "the app went to the background / the tab was hidden" comes from (document visibility, RN AppState). */
export interface VisibilitySource {
  subscribe(listener: (visible: boolean) => void): () => void;
}
