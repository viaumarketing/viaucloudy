import type { HlsAttacher } from '@viaucloudy/app-core/web';
import HlsLight from 'hls.js/light';

/**
 * hls.js integration (copied from the web player, apps/web/src/components/player/hls.ts, with TV buffer sizes):
 * an `HlsAttacher` for `createVideoElementAdapter` that loads the library, recovers from what hls.js can recover
 * from (decoder hiccups, a dropped connection) and reports the rest as a fatal `HlsPlaybackError`. On Tizen and
 * webOS it runs over the engine's Media Source Extensions; where those cannot play H.264 the TV's built-in HLS
 * player is used instead (`prefersNativeHls`).
 */

/** The part of an hls.js instance the player uses (a structural type so tests can pass a fake). */
export interface HlsInstance {
  on(event: string, listener: (event: string, data: HlsErrorData) => void): void;
  loadSource(url: string): void;
  attachMedia(media: HTMLMediaElement): void;
  startLoad(startPosition?: number): void;
  recoverMediaError(): void;
  destroy(): void;
}

/** The hls.js constructor and statics. */
export interface HlsConstructorLike {
  new (config?: Record<string, unknown>): HlsInstance;
  isSupported(): boolean;
  readonly Events: { readonly ERROR: string; readonly FRAG_BUFFERED: string };
  readonly ErrorTypes: { readonly NETWORK_ERROR: string; readonly MEDIA_ERROR: string };
}

export interface HlsErrorData {
  type: string;
  details: string;
  fatal: boolean;
  response?: { code?: number };
  error?: Error;
}

export type LoadHls = () => Promise<HlsConstructorLike>;

/**
 * The light build: the server muxes the chosen audio track into the stream and subtitles are side-loaded VTT.
 * Bundled statically: the TV build is a single classic script (no code splitting, see vite.config.ts).
 */
export const loadHlsJs: LoadHls = () => Promise.resolve(HlsLight as unknown as HlsConstructorLike);

export type HlsErrorKind = 'network' | 'media' | 'other';

/** A fatal hls.js error, after the player's own recovery attempts. */
export class HlsPlaybackError extends Error {
  readonly kind: HlsErrorKind;
  /** HTTP status of the failed request (network errors), e.g. 410 for a session the server ended. */
  readonly status: number | null;
  readonly details: string;

  constructor(kind: HlsErrorKind, details: string, status: number | null, cause?: unknown) {
    super(`HLS ${kind} error: ${details}${status ? ` (HTTP ${status})` : ''}`, { cause });
    this.name = 'HlsPlaybackError';
    this.kind = kind;
    this.status = status;
    this.details = details;
  }
}

/**
 * Segments are transcoded on demand: give the first byte time and retry 5xx (`segment_not_ready`) and dropped
 * connections with backoff (1, 2, 4, 8, 8 s) before reporting a fatal error. While the browser is offline hls.js
 * waits for the connection by itself.
 */
export const HLS_CONFIG: Record<string, unknown> = {
  enableWorker: true,
  lowLatencyMode: false,
  // TVs have little memory for media buffers (Tizen / webOS evict aggressively): keep the buffers modest.
  backBufferLength: 30,
  maxBufferLength: 30,
  maxMaxBufferLength: 60,
  maxBufferSize: 60 * 1000 * 1000,
  fragLoadPolicy: {
    default: {
      maxTimeToFirstByteMs: 20_000,
      maxLoadTimeMs: 120_000,
      timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 },
      errorRetry: {
        maxNumRetry: 5,
        retryDelayMs: 1000,
        maxRetryDelayMs: 8000,
        // Offline: give up after two quick tries, so the player says so (and retries on its own once back online)
        // instead of buffering silently for a minute.
        shouldRetry: (_config: unknown, retryCount: number, _timeout: boolean, _response: unknown, retry: boolean) =>
          isOffline() ? retry && retryCount < 2 : retry,
      },
    },
  },
};

export interface HlsAttacherOptions {
  loadHls?: LoadHls;
  /**
   * Called before a fatal network error caused by the server answering 410 (the session ended: stopped by an
   * admin, replaced …) is reported — e.g. a heartbeat, whose answer carries the reason. Reported once it settles.
   */
  onStreamGone?: () => unknown;
  /** Attempts to resume loading after a fatal network error (with backoff) before giving up. Default 3. */
  networkRecoveries?: number;
  /** `recoverMediaError()` attempts after fatal decode errors. Default 2. */
  mediaRecoveries?: number;
  /** Backoff before network recovery attempt `n` (1-based). */
  recoveryDelayMs?: (attempt: number) => number;
  /** Requests are failing and being retried (true) / media arrives again (false): "Reconnecting…" in the UI. */
  onNetworkTrouble?: (trouble: boolean) => void;
  /**
   * Requests failing for this long (while the browser is online) end in a fatal network error, so the player can
   * show it and retry on its own schedule instead of buffering silently. Default 20 s.
   */
  stallTimeoutMs?: number;
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Statuses that will not change by asking again (the session or its token is gone). */
const FINAL_STATUSES = new Set([401, 403, 404, 410]);

const defaultRecoveryDelay = (attempt: number) => Math.min(8000, 1000 * 2 ** (attempt - 1));

/** An `HlsAttacher` (see `createVideoElementAdapter`) backed by hls.js. */
export function createHlsAttacher(options: HlsAttacherOptions = {}): HlsAttacher {
  const loadHls = options.loadHls ?? loadHlsJs;
  const maxNetwork = options.networkRecoveries ?? 3;
  const maxMedia = options.mediaRecoveries ?? 2;
  const delay = options.recoveryDelayMs ?? defaultRecoveryDelay;

  return (video, url, onFatalError) => {
    let hls: HlsInstance | null = null;
    let disposed = false;
    let networkAttempts = 0;
    let mediaAttempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let trouble = false;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const armStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (!trouble || disposed) return;
        // Offline: hls.js waits for the connection by itself (the page says it is offline).
        if (isOffline()) armStallTimer();
        else fail(new HlsPlaybackError('network', 'stalled', null));
      }, options.stallTimeoutMs ?? 20_000);
    };
    const setTrouble = (next: boolean) => {
      if (trouble === next || disposed) return;
      trouble = next;
      if (next) armStallTimer();
      else if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
      options.onNetworkTrouble?.(next);
    };
    const fail = (error: unknown) => {
      if (disposed) return;
      setTrouble(false);
      onFatalError(error);
    };

    loadHls().then(
      (Hls) => {
        if (disposed) return;
        if (!Hls.isSupported()) {
          fail(new HlsPlaybackError('other', 'hlsNotSupported', null));
          return;
        }
        const instance = new Hls({ ...HLS_CONFIG });
        hls = instance;
        instance.on(Hls.Events.FRAG_BUFFERED, () => {
          // Playback moved on: later trouble gets a fresh set of recovery attempts.
          networkAttempts = 0;
          mediaAttempts = 0;
          setTrouble(false);
        });
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (disposed) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) setTrouble(true);
          if (!data.fatal) return;
          const status = data.response?.code ?? null;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            if (mediaAttempts < maxMedia) {
              mediaAttempts++;
              instance.recoverMediaError();
              return;
            }
            fail(new HlsPlaybackError('media', data.details, null, data.error));
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            const final = (status !== null && FINAL_STATUSES.has(status)) || isOffline();
            if (!final && networkAttempts < maxNetwork) {
              networkAttempts++;
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => {
                timer = null;
                if (!disposed) instance.startLoad();
              }, delay(networkAttempts));
              return;
            }
            const error = new HlsPlaybackError('network', data.details, status, data.error);
            if (status === 410 && options.onStreamGone) {
              void Promise.resolve()
                .then(() => options.onStreamGone?.())
                .catch(() => undefined)
                .then(() => fail(error));
              return;
            }
            fail(error);
            return;
          }
          fail(new HlsPlaybackError('other', data.details, status, data.error));
        });
        instance.loadSource(url);
        instance.attachMedia(video);
      },
      (error: unknown) => fail(error),
    );

    return () => {
      setTrouble(false);
      disposed = true;
      if (timer) clearTimeout(timer);
      if (stallTimer) clearTimeout(stallTimer);
      timer = null;
      hls?.destroy();
      hls = null;
    };
  };
}

/**
 * Whether to hand HLS to the engine's built-in player instead of hls.js: when the viewer chose the TV's player in
 * Settings, on Safari (the browser preview on a Mac), or where Media Source Extensions cannot play H.264 (hls.js
 * needs them). Tizen and webOS answer `canPlayType('application/vnd.apple.mpegurl')` too, but hls.js gives
 * steadier buffering and error recovery there.
 */
export function prefersNativeHls(
  env: {
    userAgent?: string;
    mediaSource?: { isTypeSupported(type: string): boolean } | null;
    engine?: 'auto' | 'native';
  } = {},
): boolean {
  if (env.engine === 'native') return true;
  const ua = env.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isSafari = /safari/i.test(ua) && !/chrome|chromium|crios|fxios|edg|android|opr|tizen|web0s|webos/i.test(ua);
  if (isSafari) return true;
  const g = globalThis as typeof globalThis & {
    ManagedMediaSource?: { isTypeSupported(type: string): boolean };
    WebKitMediaSource?: { isTypeSupported(type: string): boolean };
  };
  const mediaSource =
    env.mediaSource !== undefined
      ? env.mediaSource
      : (g.ManagedMediaSource ?? (typeof MediaSource !== 'undefined' ? MediaSource : null) ?? g.WebKitMediaSource ?? null);
  if (!mediaSource) return true;
  try {
    return !mediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"');
  } catch {
    return true;
  }
}
