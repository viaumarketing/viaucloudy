import { API_PREFIX, createApiClient, type ApiClient, type ApiClientOptions } from '@viaucloudy/api-client';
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
 * refresh (`onSessionExpired`) signs the session out, issued tokens keep the session on the profile the server
 * serves (`session.handleTokens`), and a request refused for a profile the session no longer has (deleted or
 * PIN-locked on another device: 403 `restricted_profile` to a stale token) is sent again once with a refreshed
 * token (`session.recoverRefusedProfile`).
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
    fetch: fetchImpl,
    ...clientOptions
  } = options;
  let session: SessionStore | null = null;
  const api = createApiClient({
    ...clientOptions,
    fetch: keepSessionWhenRefreshUnavailable(fetchImpl ?? ((...args) => globalThis.fetch(...args))),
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

const REFRESH_PATH = `${API_PREFIX}/auth/refresh`;

const requestUrl = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : 'url' in input ? input.url : input.href;

/**
 * The api-client's transparent refresh clears the stored tokens on every failed refresh response, also on a
 * 502/503 from a reverse proxy while the server restarts or a 429 — which would sign a TV or phone out for good.
 * Such answers are turned into network failures here: the refresh fails, the tokens stay, the next attempt
 * succeeds once the server is back. A real rejection (401) still ends the session.
 */
function keepSessionWhenRefreshUnavailable(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    if (
      (response.status >= 500 || response.status === 429) &&
      (init?.method ?? 'GET').toUpperCase() === 'POST' &&
      requestUrl(input).split('?')[0]!.endsWith(REFRESH_PATH)
    ) {
      throw new TypeError(`The server could not refresh the session (HTTP ${response.status})`);
    }
    return response;
  };
}
