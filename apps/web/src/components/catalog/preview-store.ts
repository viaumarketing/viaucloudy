'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Which card's hover preview is open: at most one on the page, opening another closes the first. */
let openKey: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  if (openKey === next) return;
  openKey = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const closeAllPreviews = () => set(null);

export function usePreviewState(key: string) {
  const open = useSyncExternalStore(
    subscribe,
    () => openKey === key,
    () => false,
  );
  const show = useCallback(() => set(key), [key]);
  const hide = useCallback(() => {
    if (openKey === key) set(null);
  }, [key]);
  return { open, show, hide };
}
