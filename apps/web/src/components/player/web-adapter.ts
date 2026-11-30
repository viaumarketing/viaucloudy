import type { PlayerAdapter, PlayerEvent, SideloadedSubtitle } from '@viaucloudy/app-core';
import { createVideoElementAdapter } from '@viaucloudy/app-core/web';
import { createHlsAttacher, prefersNativeHls, type LoadHls } from './hls';

/**
 * The web player's `PlayerAdapter`: app-core's `<video>` adapter (direct play with HTTP Range, native HLS on
 * Safari) + hls.js elsewhere, with
 *  - subtitles drawn by the page: the side-loaded WebVTT track is kept `hidden` and its active cues are handed
 *    to `subscribeCues` listeners, so captions are styled for reading over video and move above the controls;
 *  - server-ended streams told apart from network trouble: before a stream error caused by the server (HLS
 *    410, or the element's network error) is reported, `confirmStreamError` runs — the player sends a heartbeat,
 *    whose answer carries the real reason (stopped by an admin, replaced by another stream …).
 */
export interface WebPlayerAdapter extends PlayerAdapter {
  readonly video: HTMLVideoElement;
  /** Lines of the subtitle cues showing now (empty when none). Returns an unsubscribe function. */
  subscribeCues(listener: (lines: string[]) => void): () => void;
  /** Let the browser draw the cues itself (iOS native fullscreen, where the page cannot draw over the video). */
  setNativeCueRendering(native: boolean): void;
  /** hls.js is retrying failed requests (true) / media arrives again (false). */
  subscribeNetworkTrouble(listener: (trouble: boolean) => void): () => void;
}

export interface WebPlayerAdapterOptions {
  /** hls.js loader (tests inject a fake); `null` = never use hls.js. */
  loadHls?: LoadHls | null;
  /** Default: Safari, or no Media Source Extensions for H.264 (see `prefersNativeHls`). */
  preferNativeHls?: boolean;
  /** Runs before a stream error the server may have caused is reported (see above). */
  confirmStreamError?: () => unknown;
}

const SUBTITLE_SELECTOR = 'track[data-viaucloudy-subtitle]';
const MEDIA_ERR_NETWORK = 2;

/** `cue.text` without WebVTT markup (`<i>`, `<c.yellow>`, `<00:01.000>` …), entities decoded, split in lines. */
export function cueLines(cue: { text?: string }): string[] {
  const raw = (cue.text ?? '').replace(/<[^>]*>/g, '');
  const decoded = raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lrm;|&rlm;/g, '')
    .replace(/&amp;/g, '&');
  return decoded
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i]);

export function createWebPlayerAdapter(
  video: HTMLVideoElement,
  options: WebPlayerAdapterOptions = {},
): WebPlayerAdapter {
  const confirm = options.confirmStreamError;
  const loadHls = options.loadHls;
  const troubleListeners = new Set<(trouble: boolean) => void>();
  let trouble = false;
  const setTrouble = (next: boolean) => {
    if (trouble === next) return;
    trouble = next;
    for (const listener of [...troubleListeners]) listener(next);
  };
  const base = createVideoElementAdapter(video, {
    attachHls:
      loadHls === null
        ? undefined
        : createHlsAttacher({
            loadHls: loadHls ?? undefined,
            onStreamGone: confirm,
            onNetworkTrouble: setTrouble,
          }),
    preferNativeHls: options.preferNativeHls ?? prefersNativeHls(),
  });

  const cueListeners = new Set<(lines: string[]) => void>();
  let lines: string[] = [];
  let nativeCues = false;
  let boundTrack: TextTrack | null = null;
  /** Bumped by every load / unload: a deferred error of an older stream is dropped. */
  let streamSeq = 0;

  const emitCues = (next: string[]) => {
    if (sameLines(lines, next)) return;
    lines = next;
    for (const listener of [...cueListeners]) listener(next);
  };

  const readCues = () => {
    const active = boundTrack?.activeCues;
    if (!active || nativeCues) return emitCues([]);
    const next: string[] = [];
    for (let i = 0; i < active.length; i++) next.push(...cueLines(active[i] as { text?: string }));
    emitCues(next);
  };

  /** Finds the `<track>` app-core rendered for the selected subtitle and switches it to page rendering. */
  const bindTrack = () => {
    const element = video.querySelector<HTMLTrackElement>(SUBTITLE_SELECTOR);
    const track = element?.track ?? null;
    if (track !== boundTrack) {
      boundTrack?.removeEventListener('cuechange', readCues);
      boundTrack = track;
      boundTrack?.addEventListener('cuechange', readCues);
    }
    if (boundTrack) boundTrack.mode = nativeCues ? 'showing' : 'hidden';
    readCues();
  };

  const unbindTrack = () => {
    boundTrack?.removeEventListener('cuechange', readCues);
    boundTrack = null;
    emitCues([]);
  };

  const isServerSideStreamError = (error: unknown) =>
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === MEDIA_ERR_NETWORK;

  return {
    video,
    async load(url, startPositionMs, mimeType) {
      streamSeq++;
      unbindTrack();
      await base.load(url, startPositionMs, mimeType);
      bindTrack();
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
    setSubtitleTrack(track: SideloadedSubtitle | null) {
      base.setSubtitleTrack?.(track);
      bindTrack();
    },
    unload() {
      streamSeq++;
      unbindTrack();
      base.unload?.();
    },
    subscribeCues(listener) {
      cueListeners.add(listener);
      listener(lines);
      return () => {
        cueListeners.delete(listener);
      };
    },
    subscribeNetworkTrouble(listener) {
      troubleListeners.add(listener);
      listener(trouble);
      return () => {
        troubleListeners.delete(listener);
      };
    },
    setNativeCueRendering(native) {
      if (nativeCues === native) return;
      nativeCues = native;
      bindTrack();
    },
  };
}
