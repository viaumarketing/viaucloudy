import { doesFocusableExist, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { remote, type RemoteHandler } from '../lib/remote';
import { parseRoute, type Route, type RouteEntry, type Router } from '../lib/router';

const RouterContext = createContext<Router | null>(null);
const EntryContext = createContext<RouteEntry | null>(null);

export function RouterProvider({ router, children }: { router: Router; children: ReactNode }) {
  return <RouterContext.Provider value={router}>{children}</RouterContext.Provider>;
}

/** Each rendered screen gets its stack entry (its `memory` survives visits to other screens). */
export function ScreenProvider({ entry, children }: { entry: RouteEntry; children: ReactNode }) {
  return <EntryContext.Provider value={entry}>{children}</EntryContext.Provider>;
}

export function useRouter(): Router {
  const router = useContext(RouterContext);
  if (!router) throw new Error('useRouter() outside <RouterProvider>');
  return router;
}

export function useEntry(): RouteEntry {
  const entry = useContext(EntryContext);
  if (!entry) throw new Error('useEntry() outside a screen');
  return entry;
}

export function useRoute(): Route {
  const entry = useEntry();
  return useMemo(() => parseRoute(entry.path), [entry.path]);
}

/** The screen's memory (string map kept on its stack entry). */
export function useScreenMemory(): Map<string, string> {
  return useEntry().memory;
}

/**
 * Puts focus on the screen once its content is there: where it was when the viewer left the screen (Back from a
 * title page lands on the card that opened it), else `defaultKey`. Runs once per screen visit, when `ready` — and
 * once more whenever `phase` changes (an error state replaced by the content after Try again: the button that had
 * focus is gone, the content's default takes it).
 */
export function useScreenFocus(defaultKey: string | null | undefined, ready = true, phase = ''): void {
  const entry = useEntry();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (done.current === phase || !ready) return;
    const saved = entry.memory.get('focus');
    const target = saved && doesFocusableExist(saved) ? saved : defaultKey;
    if (!target) return;
    done.current = phase;
    entry.memory.delete('focus');
    void setFocus(target);
  });
}

/**
 * Registers a remote key handler while the component is mounted (and `enabled`). The latest `handler` is always
 * used; see lib/remote.ts for the order.
 */
export function useRemoteKeys(handler: RemoteHandler, options: { enabled?: boolean; priority?: number } = {}): void {
  const latest = useRef(handler);
  latest.current = handler;
  const { enabled = true, priority } = options;
  useEffect(() => {
    if (!enabled) return;
    return remote.add((key, event) => latest.current(key, event), priority);
  }, [enabled, priority]);
}

/** Back handler (true = handled). Innermost / most recent first, like `useRemoteKeys`. */
export function useBackHandler(handler: () => boolean | void, options: { enabled?: boolean; priority?: number } = {}): void {
  useRemoteKeys((key, event) => {
    if (key !== 'back') return false;
    // Holding Back auto-repeats on most remotes: one press, one step.
    if (event.repeat) return true;
    return handler() !== false;
  }, options);
}
