import { createApiClient, type ApiClient, type ApiClientOptions } from '@viaucloudy/api-client';
import { SessionStore } from '../session/store';
import { createMemoryTokenStorage, PersistentTokenStore, type TokenStorage } from '../session/tokenStorage';

export interface AppClientOptions extends Omit<ApiClientOptions, 'tokenStore'> {
  /**
   * Token persistence. Web (cookie mode): `createWebTokenStorage()` from `@viaucloudy/app-core/web`; native:
   * `createSecureStoreTokenStorage(SecureStore)`; TV web apps: `createLocalStorageTokenStorage()`.
   * Default: memory only.
   */
  storage?: TokenStorage;
}

export interface AppClient {
  api: ApiClient;
  session: SessionStore;
}

/**
 * Creates the api-client and the session store wired together: tokens persist through `storage`, a rejected
 * refresh (`onSessionExpired`; 401 or 403 `account_disabled`, not a failure while offline or the server restarts)
 * signs the session out, issued tokens keep the session on the account and profile the server serves
 * (`session.handleTokens`), and a request refused for a profile the session no longer has (deleted or PIN-locked
 * on another device: 403 `restricted_profile` to a stale token) is sent again once with a refreshed token of the
 * same account (`session.recoverRefusedProfile`).
 *
 *   const { api, session } = createAppClient({
 *     baseUrl: '', identity: { platform: 'web', deviceName: 'Chrome on macOS' },
 *     cookieRefresh: true, storage: createWebTokenStorage(),
 *   });
 */
export function createAppClient(options: AppClientOptions): AppClient {
  const {
    storage = createMemoryTokenStorage(),
    onSessionExpired,
    onTokens,
    recover,
    ...clientOptions
  } = options;
  let session: SessionStore | null = null;
  const api = createApiClient({
    ...clientOptions,
    tokenStore: new PersistentTokenStore(storage),
    onSessionExpired: () => {
      void session?.handleSessionExpired();
      onSessionExpired?.();
    },
    onTokens: (tokens) => {
      session?.handleTokens(tokens);
      onTokens?.(tokens);
    },
    recover: async (error, accessToken) =>
      (await session?.recoverRefusedProfile(error, accessToken)) === true ||
      (await recover?.(error, accessToken)) === true,
  });
  session = new SessionStore(api);
  return { api, session };
}

/**
 * A session store for an `ApiClient` built elsewhere. Forward its `onSessionExpired` to
 * `session.handleSessionExpired()` and its `onTokens` to `session.handleTokens()` (401s seen by queries and
 * mutations are forwarded by `ViauCloudyProvider` as well).
 */
export const createSessionStore = (api: ApiClient): SessionStore => new SessionStore(api);
