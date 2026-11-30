import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '@viaucloudy/app-core';
import { createVideoElementAdapter } from '@viaucloudy/app-core/web';
import { createHlsAttacher, prefersNativeHls, type LoadHls } from './hls';

/**
 * The TV app's `PlayerAdapter` (modelled on the web player's adapter, apps/web/src/components/player/web-adapter.ts,
 * copied and adapted — apps never import each other): app-core's `<video>` adapter for direct play (the TV's own
 * decoder: MKV, HEVC, AC-3 …) and HLS — through hls.js over Media Source Extensions, or the TV's built-in HLS player
 * (`engine: 'native'`, or no MSE for H.264). On top of it:
 *  - subtitles are not handed to the element: the chosen side-loaded WebVTT track is published to the player screen
 *    (`subscribeSubtitle`), which fetches, parses and draws it at a 10-foot size — TV engines render `<track>` cues
 *    tiny and unstyled, and a cross-origin `<track>` would need a CORS-mode `<video>`;
 *  - server-ended streams are told apart from network trouble: before a stream error the server may have caused
 *    (HLS 410, the element's network error) is reported, `confirmStreamError` runs — the player sends a heartbeat,
 *    whose answer carries the real reason (stopped by an admin, replaced by another stream …).
 */
export interface TvPlayerAdapter extends PlayerAdapter {
  readonly video: HTMLVideoElement;
  /** Whether HLS plays through hls.js (false: the TV's built-in player). */
  readonly usesHlsJs: boolean;
  /** The side-loaded subtitle to draw (null: none). Calls back right away with the current one. */
  subscribeSubtitle(listener: (track: SideloadedSubtitle | null) => void): () => void;
  /** hls.js is retrying failed requests (true) / media arrives again (false). */
  subscribeNetworkTrouble(listener: (trouble: boolean) => void): () => void;
}

export interface TvPlayerAdapterOptions {
  /** `native`: always the TV's built-in HLS player (Settings → This TV). Default `auto`. */
  engine?: 'auto' | 'native';
  /** hls.js loader (tests inject a fake). */
  loadHls?: LoadHls;
  /** Overrides the engine detection (tests). */
  preferNativeHls?: boolean;
  /** Runs before a stream error the server may have caused is reported (see above). */
  confirmStreamError?: () => unknown;
}

const MEDIA_ERR_NETWORK = 2;

export function createTvPlayerAdapter(video: HTMLVideoElement, options: TvPlayerAdapterOptions = {}): TvPlayerAdapter {
  const confirm = options.confirmStreamError;
  const native = options.preferNativeHls ?? prefersNativeHls({ engine: options.engine });
  const troubleListeners = new Set<(trouble: boolean) => void>();
  const subtitleListeners = new Set<(track: SideloadedSubtitle | null) => void>();
  let trouble = false;
  let subtitle: SideloadedSubtitle | null = null;
  /** Bumped by every load / unload: a deferred error of an older stream is dropped. */
  let streamSeq = 0;

  const setTrouble = (next: boolean) => {
    if (trouble === next) return;
    trouble = next;
    for (const listener of [...troubleListeners]) listener(next);
  };
  const setSubtitle = (next: SideloadedSubtitle | null) => {
    if (subtitle?.id === next?.id && subtitle?.url === next?.url) return;
    subtitle = next;
    for (const listener of [...subtitleListeners]) listener(next);
  };

  const base = createVideoElementAdapter(video, {
    attachHls: native
      ? undefined
      : createHlsAttacher({ loadHls: options.loadHls, onStreamGone: confirm, onNetworkTrouble: setTrouble }),
    preferNativeHls: native,
  });

  const isServerSideStreamError = (error: unknown) =>
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === MEDIA_ERR_NETWORK;

  return {
    video,
    usesHlsJs: !native,
    async load(url, startPositionMs, mimeType) {
      streamSeq++;
      setTrouble(false);
      await base.load(url, startPositionMs, mimeType);
    },
    play: () => base.play(),
    pause: () => base.pause(),
    seekTo: (ms) => base.seekTo(ms),
    getPositionMs: () => base.getPositionMs(),
    getDurationMs: () => base.getDurationMs(),
    isPaused: () => base.isPaused(),
    isBuffering: () => base.isBuffering(),
    subscribe(listener) {
      return base.subscribe((event: PlayerEvent) => {
        if (event.type === 'error' && confirm && isServerSideStreamError(event.error)) {
          const seq = streamSeq;
          void Promise.resolve()
            .then(confirm)
            .catch(() => undefined)
            .then(() => {
              if (seq === streamSeq) listener(event);
            });
          return;
        }
        listener(event);
      });
    },
    setSubtitleTrack(track) {
      setSubtitle(track);
    },
    unload() {
      streamSeq++;
      setTrouble(false);
      setSubtitle(null);
      base.unload?.();
    },
    subscribeSubtitle(listener) {
      subtitleListeners.add(listener);
      listener(subtitle);
      return () => {
        subtitleListeners.delete(listener);
      };
    },
    subscribeNetworkTrouble(listener) {
      troubleListeners.add(listener);
      listener(trouble);
      return () => {
        troubleListeners.delete(listener);
      };
    },
  };
}
