'use client';

import { useSyncExternalStore } from 'react';

/** Viewport width (`window.innerWidth`), re-rendering on resize. 1280 on the server. */
export function useViewportWidth(serverWidth = 1280): number {
  return useSyncExternalStore(subscribeResize, readWidth, () => serverWidth);
}

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange, { passive: true });
  return () => window.removeEventListener('resize', onChange);
}

const readWidth = () => window.innerWidth;

function useMediaQuery(query: string, serverValue: boolean): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener?.('change', onChange);
      return () => list.removeEventListener?.('change', onChange);
    },
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : serverValue),
    () => serverValue,
  );
}

/**
 * A mouse or trackpad: cards expand into a preview on hover / focus and rows page with arrows. Touch screens
 * swipe rows natively and a tap opens the title page instead.
 */
export const useCanHover = (): boolean => useMediaQuery('(hover: hover) and (pointer: fine)', true);

export const usePrefersReducedMotion = (): boolean =>
  useMediaQuery('(prefers-reduced-motion: reduce)', false);
