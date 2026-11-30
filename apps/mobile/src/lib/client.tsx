import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import {
  bindProfileRequired,
  createAppClient,
  isApiError,
  ViauCloudyProvider,
  withRetryAfterDetails,
} from '@viaucloudy/app-core';
import * as Network from 'expo-network';
import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { clientIdentity } from './identity';
import { createTokenStorage } from './tokenStorage';

/** A query that failed with a 4xx answer will fail again: do not retry it. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

function createClients(serverUrl: string) {
  const { api, session } = createAppClient({
    baseUrl: serverUrl,
    identity: clientIdentity(),
    storage: createTokenStorage(serverUrl),
    // 429s carry their Retry-After into the error, so the sign-in and PIN screens can say how long to wait.
    fetch: withRetryAfterDetails((...args) => globalThis.fetch(...args)),
  });
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 60_000, gcTime: 10 * 60_000, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
  return { api, session, queryClient };
}

let lifecycleBound = false;

/** TanStack Query on React Native: refetch when the app comes back to the foreground or the network returns. */
function bindAppLifecycle() {
  if (lifecycleBound || Platform.OS === 'web') return;
  lifecycleBound = true;
  focusManager.setEventListener((handleFocus) => {
    const subscription = AppState.addEventListener('change', (status) => handleFocus(status === 'active'));
    return () => subscription.remove();
  });
  onlineManager.setEventListener((setOnline) => {
    const subscription = Network.addNetworkStateListener((state) => {
      setOnline(state.isConnected !== false);
    });
    return () => subscription.remove();
  });
}

/**
 * api-client + session (tokens in the keychain, one session per server) + query cache for one server. Remount
 * it (key by URL) when the server changes.
 */
export function ClientProvider({ serverUrl, children }: { serverUrl: string; children: ReactNode }) {
  const [clients] = useState(() => createClients(serverUrl));
  useEffect(bindAppLifecycle, []);
  // A profile route answering 403 `profile_required` (a PIN was set on the profile from another device) sends the
  // session back to "Who's watching?" instead of failing every row.
  useEffect(() => bindProfileRequired(clients.session, clients.queryClient), [clients]);
  return (
    <ViauCloudyProvider api={clients.api} session={clients.session} queryClient={clients.queryClient}>
      {children}
    </ViauCloudyProvider>
  );
}
