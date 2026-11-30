import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { storage } from '../platform/storage';
import { toServerOrigin } from './serverAddress';

/**
 * Which server the app talks to: the one baked into the build (`VITE_SERVER_URL`, no "Change server" then), or the
 * address entered on the first-run screen (remembered in localStorage). Installed TV apps run from `file://`, so the
 * address is always absolute and the server must allow the app's origin (`CORS_ORIGINS`, see docs/APPS.md).
 */
const STORAGE_KEY = 'viaucloudy.tv.server';

/** `VITE_SERVER_URL` as a server origin (a pasted `/api/v1` is removed), or null. */
export function parseBakedServer(raw: string | undefined | null): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return toServerOrigin(url);
  } catch {
    return null;
  }
}

export const BAKED_SERVER = parseBakedServer(import.meta.env.VITE_SERVER_URL);

export interface ServerContextValue {
  url: string | null;
  /** Baked into the build: the viewer cannot change it. */
  fixed: boolean;
  /** The server used before "Change server" (Back on the server screen returns to it), or null. */
  previous: string | null;
  setServer(url: string): void;
  forget(): void;
}

const ServerContext = createContext<ServerContextValue | null>(null);

export function ServerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ stored: string | null; previous: string | null }>(() => ({
    stored: BAKED_SERVER ? null : storage.get(STORAGE_KEY),
    previous: null,
  }));
  const setServer = useCallback((url: string) => {
    storage.set(STORAGE_KEY, url);
    setState({ stored: url, previous: null });
  }, []);
  const forget = useCallback(() => {
    storage.remove(STORAGE_KEY);
    setState((s) => ({ stored: null, previous: s.stored ?? s.previous }));
  }, []);
  const value = useMemo<ServerContextValue>(
    () => ({ url: BAKED_SERVER ?? state.stored, fixed: BAKED_SERVER !== null, previous: state.previous, setServer, forget }),
    [state, setServer, forget],
  );
  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export function useServer(): ServerContextValue {
  const value = useContext(ServerContext);
  if (!value) throw new Error('useServer() outside <ServerProvider>');
  return value;
}
