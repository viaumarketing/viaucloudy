import { QueryClient } from '@tanstack/react-query';
import type { Me } from '@viaucloudy/contracts';
import type { ReactNode } from 'react';
import { createAppClient, ViauCloudyProvider, type TokenStorage } from '../src';
import { FakeServer } from './fakeServer';
import { makeMe, makeTokens } from './fixtures';

export const BASE_URL = 'https://watch.example.test';

export interface SetupOptions {
  server?: FakeServer;
  storage?: TokenStorage;
  /** Web cookie mode (default true). */
  cookie?: boolean;
  /** Install /auth/refresh + /auth/me answering with this `me` (signed-in bootstrap). */
  me?: Me | null;
  bootstrap?: boolean;
}

export function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

/** Builds the client, session and query client against a fake server, plus a provider `wrapper`. */
export function setup(options: SetupOptions = {}) {
  const server = options.server ?? new FakeServer();
  if (options.me) {
    const me = options.me;
    server.on('POST', '/auth/refresh', () =>
      makeTokens({ refreshToken: undefined, profileId: me.profile?.id ?? null }),
    );
    server.on('GET', '/auth/me', () => me);
  }
  const { api, session } = createAppClient({
    baseUrl: BASE_URL,
    identity: { platform: 'web', deviceName: 'Test browser' },
    cookieRefresh: options.cookie ?? true,
    storage: options.storage,
    fetch: server.fetch,
  });
  const queryClient = createTestQueryClient();
  const wrapper = ({ children }: { children?: ReactNode }) => (
    <ViauCloudyProvider
      api={api}
      session={session}
      queryClient={queryClient}
      bootstrap={options.bootstrap ?? true}
    >
      {children}
    </ViauCloudyProvider>
  );
  return { server, api, session, queryClient, wrapper };
}

export const signedInMe = (overrides: Partial<Me> = {}) => makeMe(overrides);
