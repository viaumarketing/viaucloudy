import { QueryClient } from '@tanstack/react-query';
import type { Platform } from '@viaucloudy/contracts';
import { createAppClient, ViauCloudyProvider } from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { useState, type ReactNode } from 'react';
import { deviceName, runtime, type TvRuntime } from '../platform/runtime';
import { serverStorageKey } from './serverAddress';

export const APP_VERSION = __APP_VERSION__;

/** The platform this app signs in as: `tizen` / `webos` on the TVs, `web` in the browser preview. */
export function identityPlatform(rt: TvRuntime): Platform {
  return rt === 'browser' ? 'web' : rt;
}

/** localStorage key of a server's session: sessions of different servers never mix. */
export const sessionStorageKey = (serverUrl: string) => `viaucloudy.session.${serverStorageKey(serverUrl)}`;

/**
 * The api-client + session for one server, in **token mode**: the app runs from `file://` (no cookies there; webOS
 * does not keep cookies for packaged apps at all), so the refresh token is kept in localStorage — which Tizen and
 * webOS persist per app — through app-core's `createLocalStorageTokenStorage`, and the access token is sent as a
 * bearer header. The provider is keyed by the server URL (a new server starts a fresh client and cache).
 */
export function ClientProvider({ serverUrl, children }: { serverUrl: string; children: ReactNode }) {
  const [client] = useState(() => {
    const { api, session } = createAppClient({
      baseUrl: serverUrl,
      identity: { platform: identityPlatform(runtime), deviceName: deviceName(runtime), appVersion: APP_VERSION },
      storage: createLocalStorageTokenStorage({ key: sessionStorageKey(serverUrl) }),
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false },
      },
    });
    return { api, session, queryClient };
  });
  return (
    <ViauCloudyProvider api={client.api} session={client.session} queryClient={client.queryClient}>
      {children}
    </ViauCloudyProvider>
  );
}
