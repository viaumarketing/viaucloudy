import { useCallback, useState } from 'react';
import type { PlayerAdapter } from '../playback/adapter';
import { createVideoElementAdapter, type VideoElementAdapterOptions } from './videoAdapter';

export interface VideoElementAdapterBinding {
  /** Pass as the `<video>`'s `ref` (stable). */
  ref: (video: HTMLVideoElement | null) => void;
  /** The adapter of the mounted element (null until it mounts) — pass to `usePlayback({ adapter })`. */
  adapter: PlayerAdapter | null;
}

/**
 * One `PlayerAdapter` per mounted `<video>` element. `options` are read when the element mounts. (An inline
 * `ref={(el) => setAdapter(createVideoElementAdapter(el))}` creates a new ref, and so a new adapter, on every
 * render and never settles.)
 *
 *   const video = useVideoElementAdapter({ attachHls });
 *   const { state, controller } = usePlayback({ adapter: video.adapter, capabilities });
 *   return <video ref={video.ref} playsInline />;
 */
export function useVideoElementAdapter(options: VideoElementAdapterOptions = {}): VideoElementAdapterBinding {
  const [state, setState] = useState<{ video: HTMLVideoElement; adapter: PlayerAdapter } | null>(null);
  const [initialOptions] = useState(options);
  const ref = useCallback(
    (video: HTMLVideoElement | null) =>
      setState((current) => {
        if (current?.video === video) return current;
        return video ? { video, adapter: createVideoElementAdapter(video, initialOptions) } : null;
      }),
    [initialOptions],
  );
  return { ref, adapter: state?.adapter ?? null };
}
