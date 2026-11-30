import { QueryClient } from '@tanstack/react-query';
import type { Platform } from '@viaucloudy/contracts';
import {
  bindProfileRequired,
  createAppClient,
  ViauCloudyProvider,
  withLegacyTokenStorage,
  withRetryAfterDetails,
  type TokenStorage,
} from '@viaucloudy/app-core';
import { createLocalStorageTokenStorage } from '@viaucloudy/app-core/web';
import { useEffect, useState, type ReactNode } from 'react';
import { deviceName, runtime, type TvRuntime } from '../platform/runtime';
import { legacyServerStorageKey, serverStorageKey } from './serverAddress';

export const APP_VERSION = __APP_VERSION__;

/** The platform this app signs in as: `tizen` / `webos` on the TVs, `web` in the browser preview. */
export function identityPlatform(rt: TvRuntime): Platform {
  return rt === 'browser' ? 'web' : rt;
}

/**
 * localStorage key of a server's session: the exact server URL, scheme included, so the sessions of different
 * servers — or of `https://` and `http://` of one host — never mix.
 */
export const sessionStorageKey = (serverUrl: string) => `viaucloudy.session.${serverStorageKey(serverUrl)}`;

/**
 * The token storage of a server. A session stored by an older version under the scheme-less key moves over for an
 * https server only: an http server never inherits it (the tokens may have been issued over https).
 */
export function createSessionStorage(
  serverUrl: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): TokenStorage {
  const legacyKey = legacyServerStorageKey(serverUrl);
  return withLegacyTokenStorage(
    createLocalStorageTokenStorage({ key: sessionStorageKey(serverUrl), storage }),
    legacyKey ? createLocalStorageTokenStorage({ key: `viaucloudy.session.${legacyKey}`, storage }) : null,
  );
}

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
      storage: createSessionStorage(serverUrl),
      // 429s carry their Retry-After into the error (when the server exposes the header to the TV's origin).
      fetch: withRetryAfterDetails((...args) => globalThis.fetch(...args)),
    });
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: false },
      },
    });
    return { api, session, queryClient };
  });
  // A profile route answering 403 `profile_required` (a PIN was set on the profile from another device) sends the
  // session back to "Who's watching?" instead of failing every row.
  useEffect(() => bindProfileRequired(client.session, client.queryClient), [client]);
  return (
    <ViauCloudyProvider api={client.api} session={client.session} queryClient={client.queryClient}>
      {children}
    </ViauCloudyProvider>
  );
}
