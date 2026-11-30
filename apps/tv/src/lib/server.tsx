import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { brand } from './brand';
import { PREF_KEYS, prefs } from './storage';

export type ServerState =
  | { status: 'loading' }
  /** No server baked into this build and none chosen yet: show "Connect to your server". */
  | { status: 'unset' }
  | { status: 'ready'; url: string; /** Baked into the build: cannot be changed in the app. */ fixed: boolean };

interface ServerContextValue {
  state: ServerState;
  /** Remember a server checked by `checkServerAddress`. */
  choose(url: string): Promise<void>;
  /** Forget the chosen server (sign out first). No-op for a server baked into the build. */
  forget(): Promise<void>;
}

const ServerContext = createContext<ServerContextValue | null>(null);

interface StoredServer {
  url: string;
}

/** Which ViauCloudy server this TV talks to: the build's own, or the one entered on first launch. */
export function ServerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ServerState>(() =>
    brand.serverUrl ? { status: 'ready', url: brand.serverUrl, fixed: true } : { status: 'loading' },
  );

  useEffect(() => {
    if (brand.serverUrl) return;
    let alive = true;
    void prefs.get<StoredServer>(PREF_KEYS.server).then((stored) => {
      if (!alive) return;
      setState(
        stored && typeof stored.url === 'string' && /^https?:\/\//.test(stored.url)
          ? { status: 'ready', url: stored.url, fixed: false }
          : { status: 'unset' },
      );
    });
    return () => {
      alive = false;
    };
  }, []);

  const choose = useCallback(async (url: string) => {
    if (brand.serverUrl) return;
    await prefs.set(PREF_KEYS.server, { url } satisfies StoredServer);
    setState({ status: 'ready', url, fixed: false });
  }, []);

  const forget = useCallback(async () => {
    if (brand.serverUrl) return;
    await prefs.remove(PREF_KEYS.server);
    setState({ status: 'unset' });
  }, []);

  const value = useMemo(() => ({ state, choose, forget }), [state, choose, forget]);
  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export function useServer(): ServerContextValue {
  const value = useContext(ServerContext);
  if (!value) throw new Error('useServer() must be used inside <ServerProvider>');
  return value;
}
