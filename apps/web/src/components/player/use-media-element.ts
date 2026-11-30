'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** Buffered ranges in ms (`[start, end]`). */
export type BufferedRanges = Array<[number, number]>;

export interface MediaElementState {
  volume: number;
  muted: boolean;
  playbackRate: number;
  buffered: BufferedRanges;
  pictureInPicture: boolean;
}

const INITIAL: MediaElementState = {
  volume: 1,
  muted: false,
  playbackRate: 1,
  buffered: [],
  pictureInPicture: false,
};

export function readBuffered(video: Pick<HTMLVideoElement, 'buffered'>): BufferedRanges {
  const out: BufferedRanges = [];
  const ranges = video.buffered;
  if (!ranges) return out;
  for (let i = 0; i < ranges.length; i++) {
    out.push([Math.round(ranges.start(i) * 1000), Math.round(ranges.end(i) * 1000)]);
  }
  return out;
}

const sameRanges = (a: BufferedRanges, b: BufferedRanges) =>
  a.length === b.length && a.every(([s, e], i) => Math.abs(s - b[i]![0]) < 250 && Math.abs(e - b[i]![1]) < 250);

const EVENTS = [
  'volumechange',
  'ratechange',
  'progress',
  'loadedmetadata',
  'emptied',
  'timeupdate',
  'seeked',
  'enterpictureinpicture',
  'leavepictureinpicture',
] as const;

/** Volume, mute, rate, buffered ranges and picture-in-picture of a `<video>` (re-renders only on change). */
export function useMediaElementState(video: HTMLVideoElement | null): MediaElementState {
  const [state, setState] = useState<MediaElementState>(INITIAL);
  useEffect(() => {
    if (!video) return;
    const sync = () =>
      setState((current) => {
        const buffered = readBuffered(video);
        const pip = typeof document !== 'undefined' && document.pictureInPictureElement === video;
        const next: MediaElementState = {
          volume: video.volume,
          muted: video.muted,
          playbackRate: video.playbackRate,
          buffered: sameRanges(current.buffered, buffered) ? current.buffered : buffered,
          pictureInPicture: pip,
        };
        return next.volume === current.volume &&
          next.muted === current.muted &&
          next.playbackRate === current.playbackRate &&
          next.buffered === current.buffered &&
          next.pictureInPicture === current.pictureInPicture
          ? current
          : next;
      });
    sync();
    for (const type of EVENTS) video.addEventListener(type, sync);
    return () => {
      for (const type of EVENTS) video.removeEventListener(type, sync);
    };
  }, [video]);
  return state;
}

// ---- fullscreen ------------------------------------------------------------------------------------------------

type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type WebkitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsFullscreen?: boolean;
};

const fullscreenElement = () => {
  if (typeof document === 'undefined') return null;
  const doc = document as WebkitDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
};

const subscribeFullscreen = (onChange: () => void) => {
  document.addEventListener('fullscreenchange', onChange);
  document.addEventListener('webkitfullscreenchange', onChange);
  return () => {
    document.removeEventListener('fullscreenchange', onChange);
    document.removeEventListener('webkitfullscreenchange', onChange);
  };
};

/** Whether this browser can go fullscreen: the page (desktop, Android, iPad) or the bare video (iPhone). */
export function canFullscreen(video: HTMLVideoElement | null): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  if (doc.fullscreenEnabled || doc.webkitFullscreenEnabled) return true;
  return typeof (video as WebkitVideo | null)?.webkitEnterFullscreen === 'function';
}

/**
 * Fullscreen state + toggle. The whole page goes fullscreen (not just the player box), so menus and dialogs —
 * portalled to `<body>` — stay visible; on iPhone, where only the video can, the native player takes over.
 * On phones the screen turns to landscape where the browser allows it.
 */
export function useFullscreen(video: HTMLVideoElement | null) {
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    () => fullscreenElement() !== null,
    () => false,
  );

  const enter = useCallback(async () => {
    const root = document.documentElement as WebkitElement;
    try {
      if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
      else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
      else (video as WebkitVideo | null)?.webkitEnterFullscreen?.();
    } catch {
      (video as WebkitVideo | null)?.webkitEnterFullscreen?.();
      return;
    }
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (window.matchMedia?.('(pointer: coarse)').matches) void orientation?.lock?.('landscape').catch(() => undefined);
  }, [video]);

  const exit = useCallback(async () => {
    const doc = document as WebkitDocument;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) await doc.exitFullscreen();
      else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
    } catch {
      // Already left (e.g. the browser's own Esc handling won the race).
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Not locked.
    }
  }, []);

  const toggle = useCallback(() => (fullscreenElement() ? exit() : enter()), [enter, exit]);
  return { isFullscreen, enter, exit, toggle };
}

// ---- picture-in-picture --------------------------------------------------------------------------------------

export function canPictureInPicture(video: HTMLVideoElement | null): boolean {
  if (!video || typeof document === 'undefined') return false;
  return (
    !!document.pictureInPictureEnabled &&
    typeof video.requestPictureInPicture === 'function' &&
    !video.disablePictureInPicture
  );
}

export async function togglePictureInPicture(video: HTMLVideoElement | null): Promise<void> {
  if (!video) return;
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await video.requestPictureInPicture();
  } catch {
    // Refused (no metadata yet, or not allowed without a user gesture): nothing to do.
  }
}

// ---- connection ----------------------------------------------------------------------------------------------

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

/** `navigator.onLine`, live. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine !== false,
    () => true,
  );
}
