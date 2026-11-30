'use client';

import { useCallback, useState } from 'react';
import { createWebPlayerAdapter, type WebPlayerAdapter, type WebPlayerAdapterOptions } from './web-adapter';

export interface WebPlayerBinding {
  /** The `<video>`'s ref (stable). */
  ref: (video: HTMLVideoElement | null) => void;
  /** The adapter of the mounted element; null until it mounts. */
  adapter: WebPlayerAdapter | null;
}

/** One `WebPlayerAdapter` per mounted `<video>`; `options` are read when the element mounts. */
export function useWebPlayer(options: WebPlayerAdapterOptions = {}): WebPlayerBinding {
  const [state, setState] = useState<{ video: HTMLVideoElement; adapter: WebPlayerAdapter } | null>(null);
  const [initialOptions] = useState(options);
  const ref = useCallback(
    (video: HTMLVideoElement | null) =>
      setState((current) => {
        if (current?.video === video) return current;
        return video ? { video, adapter: createWebPlayerAdapter(video, initialOptions) } : null;
      }),
    [initialOptions],
  );
  return { ref, adapter: state?.adapter ?? null };
}
