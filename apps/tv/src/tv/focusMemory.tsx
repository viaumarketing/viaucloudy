import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from 'react';
import { focusElement } from './engine';

interface FocusMemory {
  /** Called by every Focusable of the screen when it gains focus. */
  remember(node: unknown): void;
}

const FocusMemoryContext = createContext<FocusMemory | null>(null);

/**
 * Remembers the last focused element of a screen and gives it focus back when the screen is shown again
 * (back from a title page or the player), instead of wherever the platform would put it.
 */
export function FocusMemoryScope({ children }: { children: ReactNode }) {
  const last = useRef<unknown>(null);
  const shownBefore = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (!shownBefore.current) {
        shownBefore.current = true;
        return;
      }
      // After the screen transition settled and the returning screen's views are attached again.
      const timer = setTimeout(() => {
        if (last.current) focusElement(last.current);
      }, 80);
      return () => clearTimeout(timer);
    }, []),
  );

  const value = useMemo<FocusMemory>(
    () => ({
      remember(node) {
        last.current = node;
      },
    }),
    [],
  );
  return <FocusMemoryContext.Provider value={value}>{children}</FocusMemoryContext.Provider>;
}

export function useFocusMemory(): FocusMemory | null {
  return useContext(FocusMemoryContext);
}
