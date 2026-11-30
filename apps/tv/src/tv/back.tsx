import { router, useIsFocused, usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import { BackStack, shouldCaptureMenuKey } from './backStack';
import { isTVOS, TVEventControl } from './primitives';

/** The app-wide stack of Back / Menu handlers. */
export const backStack = new BackStack();

/**
 * Handles the remote's Back (Android TV / Fire TV), Menu (Apple TV) or Escape (browser preview) while mounted
 * and `enabled`. Return true when the press was handled; false lets the next handler — and finally the
 * navigator (pop the screen) or the system (leave the app) — take it. Handlers of a screen covered by another
 * one (a title page pushed over Home) are inactive until their screen shows again.
 */
export function useBackHandler(handler: () => boolean, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  const focused = useIsFocused();
  const active = enabled && focused;
  useEffect(() => {
    if (!active) return;
    return backStack.push(() => ref.current());
  }, [active]);
}

/**
 * Connects `backStack` to the platform, once, inside the navigation container:
 *
 * - Android: one `hardwareBackPress` listener, re-registered whenever the stack changes so it always runs
 *   before the navigator's own listener (React Native calls the newest listener first).
 * - Apple TV: the Menu key is captured only while a handler is registered or a screen can be popped;
 *   otherwise Menu leaves the app as tvOS expects.
 * - Browser preview: Escape / Backspace (outside text fields).
 */
export function BackKeyBridge() {
  const pathname = usePathname();
  const [handlers, setHandlers] = useState(backStack.size);

  useEffect(() => backStack.subscribe(() => setHandlers(backStack.size)), []);

  // Native back button.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let subscription: { remove(): void } | null = null;
    const register = () => {
      subscription?.remove();
      subscription = BackHandler.addEventListener('hardwareBackPress', () => backStack.dispatch());
    };
    // Deferred: the navigation container registers its listener in an effect of the same commit.
    const timer = setTimeout(register, 0);
    const unsubscribe = backStack.subscribe(register);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      subscription?.remove();
    };
  }, []);

  // Apple TV Menu key.
  useEffect(() => {
    if (!isTVOS) return;
    if (shouldCaptureMenuKey(handlers, router.canGoBack())) TVEventControl.enableTVMenuKey();
    else TVEventControl.disableTVMenuKey();
  }, [handlers, pathname]);

  // Browser preview.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Backspace' && event.key !== 'BrowserBack') return;
      const target = event.target as HTMLElement | null;
      if (event.key === 'Backspace' && target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (!backStack.dispatch() && router.canGoBack()) router.back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return null;
}
