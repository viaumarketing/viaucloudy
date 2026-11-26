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
 * Creates the api-client and the session store wired together: tokens persist through `storage`, and a
 * rejected refresh (`onSessionExpired`) signs the session out.
 *
 *   const { api, session } = createAppClient({
 *     baseUrl: '', identity: { platform: 'web', deviceName: 'Chrome on macOS' },
 *     cookieRefresh: true, storage: createWebTokenStorage(),
 *   });
 */
export function createAppClient(options: AppClientOptions): AppClient {
  const { storage = createMemoryTokenStorage(), onSessionExpired, ...clientOptions } = options;
  let session: SessionStore | null = null;
  const api = createApiClient({
    ...clientOptions,
    tokenStore: new PersistentTokenStore(storage),
    onSessionExpired: () => {
      void session?.handleSessionExpired();
      onSessionExpired?.();
    },
  });
  session = new SessionStore(api);
  return { api, session };
}

/**
 * A session store for an `ApiClient` built elsewhere. Forward its `onSessionExpired` to
 * `session.handleSessionExpired()` (401s seen by queries are forwarded by `ViauCloudyProvider` as well).
 */
export const createSessionStore = (api: ApiClient): SessionStore => new SessionStore(api);
