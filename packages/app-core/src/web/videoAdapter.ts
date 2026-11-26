import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '../playback/adapter';

/**
 * Attaches an HLS stream to the element where it has no native HLS (Chrome, Firefox, Edge), e.g. with hls.js:
 *
 *   attachHls: (video, url) => { const hls = new Hls(); hls.loadSource(url); hls.attachMedia(video); return () => hls.destroy(); }
 *
 * Return a cleanup function, and call `onFatalError` for unrecoverable library errors (hls.js `ERROR` events
 * with `data.fatal`); the element's own `error` event is forwarded automatically.
 */
export type HlsAttacher = (
  video: HTMLVideoElement,
  url: string,
  onFatalError: (error: unknown) => void,
) => (() => void) | void;

export interface VideoElementAdapterOptions {
  attachHls?: HlsAttacher;
  /** Use the element's native HLS when it has one (Safari, Tizen, webOS). Default true. */
  preferNativeHls?: boolean;
}

const HLS_MIME = /mpegurl/i;
const HAVE_FUTURE_DATA = 3;
const SUBTITLE_ATTR = 'data-viaucloudy-subtitle';

/**
 * `PlayerAdapter` over an `HTMLVideoElement` (web player and the Tizen/webOS app). Plays files directly and
 * HLS natively or through `attachHls`; side-loads WebVTT subtitles as `<track>` elements.
 */
export function createVideoElementAdapter(
  video: HTMLVideoElement,
  options: VideoElementAdapterOptions = {},
): PlayerAdapter {
  const listeners = new Set<(event: PlayerEvent) => void>();
  let detachHls: (() => void) | null = null;
  let subtitle: SideloadedSubtitle | null = null;
  /** Rejects the `load()` still waiting for metadata (a newer load or `unload()` replaced its source). */
  let abortPendingLoad: (() => void) | null = null;

  const emit = (event: PlayerEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  const positionMs = () => Math.round(video.currentTime * 1000);

  const handlers: Array<[keyof HTMLMediaElementEventMap, () => void]> = [
    ['playing', () => emit({ type: 'playing' })],
    ['pause', () => emit({ type: 'paused' })],
    ['waiting', () => emit({ type: 'buffering', buffering: true })],
    ['canplay', () => emit({ type: 'buffering', buffering: false })],
    ['timeupdate', () => emit({ type: 'timeupdate', positionMs: positionMs() })],
    ['seeked', () => emit({ type: 'seeked', positionMs: positionMs() })],
    [
      'durationchange',
      () =>
        Number.isFinite(video.duration) &&
        emit({ type: 'durationchange', durationMs: video.duration * 1000 }),
    ],
    ['ended', () => emit({ type: 'ended' })],
    ['error', () => emit({ type: 'error', error: video.error })],
  ];

  const resetSource = () => {
    abortPendingLoad?.();
    detachHls?.();
    detachHls = null;
    video.removeAttribute('src');
  };

  const renderSubtitle = () => {
    for (const el of Array.from(video.querySelectorAll(`track[${SUBTITLE_ATTR}]`))) el.remove();
    for (const track of Array.from(video.textTracks ?? [])) track.mode = 'disabled';
    if (!subtitle) return;
    const el = document.createElement('track');
    el.setAttribute(SUBTITLE_ATTR, subtitle.id);
    el.kind = 'subtitles';
    el.label = subtitle.label;
    if (subtitle.language) el.srclang = subtitle.language;
    el.src = subtitle.url;
    el.default = true;
    video.appendChild(el);
    if (el.track) el.track.mode = 'showing';
  };

  return {
    load(url, startPositionMs, mimeType) {
      resetSource();
      return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onError);
          if (abortPendingLoad === abort) abortPendingLoad = null;
        };
        const abort = () => {
          cleanup();
          reject(new DOMException('The load was superseded', 'AbortError'));
        };
        abortPendingLoad = abort;
        const onLoaded = () => {
          cleanup();
          if (startPositionMs > 0) video.currentTime = startPositionMs / 1000;
          renderSubtitle();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(video.error ?? new Error('The video could not be loaded'));
        };
        video.addEventListener('loadedmetadata', onLoaded);
        video.addEventListener('error', onError);

        const nativeHls =
          (options.preferNativeHls ?? true) && video.canPlayType('application/vnd.apple.mpegurl') !== '';
        if (HLS_MIME.test(mimeType) && !nativeHls) {
          if (!options.attachHls) {
            cleanup();
            reject(new Error('This browser needs an HLS library (pass attachHls)'));
            return;
          }
          detachHls =
            options.attachHls(video, url, (error) => {
              cleanup();
              reject(error);
              emit({ type: 'error', error });
            }) ?? null;
        } else {
          video.src = url;
          video.load();
        }
      });
    },
    play: () => video.play(),
    pause: () => video.pause(),
    seekTo: (ms) => {
      video.currentTime = Math.max(0, ms) / 1000;
    },
    getPositionMs: positionMs,
    getDurationMs: () => (Number.isFinite(video.duration) ? video.duration * 1000 : 0),
    isPaused: () => video.paused,
    isBuffering: () => !video.paused && video.readyState < HAVE_FUTURE_DATA,
    subscribe(listener) {
      if (listeners.size === 0) for (const [type, handler] of handlers) video.addEventListener(type, handler);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0)
          for (const [type, handler] of handlers) video.removeEventListener(type, handler);
      };
    },
    setSubtitleTrack(track) {
      subtitle = track;
      renderSubtitle();
    },
    unload() {
      resetSource();
      video.load();
    },
  };
}
