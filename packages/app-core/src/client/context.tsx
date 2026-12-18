import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import type { ApiClient } from '@vyntrix/api-client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { bindQueryClient } from '../session/queryBinding';
import { SessionStore } from '../session/store';

const ApiContext = createContext<ApiClient | null>(null);
const SessionContext = createContext<SessionStore | null>(null);

export interface VyntrixProviderProps {
  /** From `createAppClient()` (recommended) or `createApiClient()`. */
  api: ApiClient;
  queryClient: QueryClient;
  /** From `createAppClient()`. Omitted → a store is created for `api`. */
  session?: SessionStore;
  /** Restore the session on mount (default true). Set false to call `session.bootstrap()` yourself. */
  bootstrap?: boolean;
  children?: ReactNode;
}

/**
 * Root provider of every Vyntrix React app: TanStack Query + api-client + session store. Binds the query
 * cache to the session (cleared on sign-out, profile caches dropped on profile switch) and bootstraps it.
 */
export function VyntrixProvider({
  api,
  queryClient,
  session: given,
  bootstrap = true,
  children,
}: VyntrixProviderProps) {
  const [session] = useState(() => given ?? new SessionStore(api));

  useEffect(() => bindQueryClient(session, queryClient), [session, queryClient]);

  useEffect(() => {
    if (bootstrap) void session.bootstrap();
  }, [session, bootstrap]);

  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={api}>
        <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}

/** The configured api-client (for direct calls and `api.image(key, width)`). */
export function useApi(): ApiClient {
  const api = useContext(ApiContext);
  if (!api) throw new Error('useApi() must be used inside <VyntrixProvider>');
  return api;
}

/** The session store (actions: `signIn`, `signOut`, `selectProfile`, `refreshMe` …). */
export function useSessionStore(): SessionStore {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSessionStore() must be used inside <VyntrixProvider>');
  return session;
}
