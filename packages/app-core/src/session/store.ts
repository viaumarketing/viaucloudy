import type { ApiClient, ApiError, StoredTokens } from '@viaucloudy/api-client';
import type { Me } from '@viaucloudy/contracts';
import { ExternalStore } from '../lib/externalStore';
import { isApiError, isRestrictedProfileError, isTransientError } from '../lib/errors';
import { isRestrictedProfile, LOADING_SESSION, type SessionState } from './state';
import { readAccessTokenIdentity } from './tokenClaims';
import { PersistentTokenStore } from './tokenStorage';

export interface SignInInput {
  email: string;
  password: string;
}

export interface SignUpInput extends SignInInput {
  displayName?: string;
}

export type ProfileSelectionFailure = 'pin_required' | 'invalid_pin' | 'rate_limited';

export type SelectProfileResult =
  | { ok: true; me: Me }
  /** `error`: the API answer, e.g. for `rate_limited` its message (which limit) and wait — see `rateLimitMessage`. */
  | { ok: false; reason: ProfileSelectionFailure; error?: ApiError };

const noop = () => undefined;

/**
 * Framework-agnostic session state machine (`loading` → `signedOut` | `signedIn` | `error`). Subscribe with
 * `useSyncExternalStore(store.subscribe, store.getSnapshot)` — or use the React hooks in this package.
 *
 * Every transition bumps an epoch; async work started under an older epoch never overwrites newer state (a
 * slow `/auth/me` cannot resurrect a session the user just signed out of, or show the previous profile).
 */
export class SessionStore extends ExternalStore<SessionState> {
  private epoch = 0;
  private meSeq = 0;
  private bootstrapped = false;
  private bootstrapping: Promise<SessionState> | null = null;
  /** The server-side logout of the last `signOut()`; a new sign-in waits for it (it clears the stored tokens). */
  private signingOut: Promise<void> | null = null;
  /** Sign-ins / profile selections in flight: the tokens they store are followed by their own /auth/me. */
  private issuing = 0;
  /** The `recoverRefusedProfile` run in flight, keyed by the access token of the refused request. */
  private recovery: { accessToken: string; retry: Promise<boolean> } | null = null;
  private readonly unsubscribeStorage: () => void;

  constructor(readonly api: ApiClient) {
    super(LOADING_SESSION);
    const tokens = api.http.tokens;
    this.unsubscribeStorage =
      tokens instanceof PersistentTokenStore && tokens.storage.subscribe
        ? tokens.storage.subscribe((event) => this.onStorageEvent(tokens, event))
        : noop;
  }

  /**
   * Restores the session: web (cookie mode) refreshes via the httpOnly cookie, native apps use their stored
   * tokens; then loads `/auth/me`. Concurrent calls share one run; once settled it is a no-op unless the last
   * attempt failed with `error` or `force` is set.
   */
  bootstrap(options: { force?: boolean } = {}): Promise<SessionState> {
    if (this.bootstrapping) return this.bootstrapping;
    const current = this.getSnapshot();
    if (this.bootstrapped && !options.force && current.status !== 'error') return Promise.resolve(current);
    this.bootstrapping = this.runBootstrap().finally(() => {
      this.bootstrapped = true;
      this.bootstrapping = null;
    });
    return this.bootstrapping;
  }

  async signIn(input: SignInInput): Promise<Me> {
    const epoch = ++this.epoch;
    await this.signOutSettled();
    await this.issuingTokens(() => this.api.auth.login({ email: input.email, password: input.password }));
    return this.loadMe(epoch);
  }

  /** Creates the account (the first account on a server becomes its owner) and signs in. */
  async signUp(input: SignUpInput): Promise<Me> {
    const epoch = ++this.epoch;
    await this.signOutSettled();
    await this.issuingTokens(() =>
      this.api.auth.register({
        email: input.email,
        password: input.password,
        ...(input.displayName ? { displayName: input.displayName } : {}),
      }),
    );
    return this.loadMe(epoch);
  }

  /** Signs out immediately in the UI; revokes the server session in the background (tokens are always cleared). */
  async signOut(): Promise<void> {
    ++this.epoch;
    this.bootstrapped = true;
    this.setState({ status: 'signedOut', reason: 'signed_out' });
    const logout = this.api.auth.logout().then(noop, noop);
    this.signingOut = logout;
    await logout;
    if (this.signingOut === logout) this.signingOut = null;
  }

  /**
   * "Who's watching?": selects a profile (with its PIN when locked) and reloads `/auth/me`. PIN problems are
   * returned, not thrown, so a PIN pad can react; other errors reject.
   */
  async selectProfile(profileId: string, options: { pin?: string } = {}): Promise<SelectProfileResult> {
    const epoch = ++this.epoch;
    try {
      await this.issuingTokens(() =>
        this.api.auth.selectProfile({ profileId, ...(options.pin ? { pin: options.pin } : {}) }),
      );
    } catch (err) {
      if (isApiError(err, 'profile_pin_required')) return { ok: false, reason: 'pin_required' };
      if (isApiError(err, 'invalid_pin')) return { ok: false, reason: 'invalid_pin' };
      if (isApiError(err, 'rate_limited')) return { ok: false, reason: 'rate_limited', error: err };
      throw err;
    }
    try {
      return { ok: true, me: await this.loadMe(epoch) };
    } catch (err) {
      // The stored token now carries the new profile: never keep showing (and caching catalog data for) the
      // previous one — fall back to "Who's watching?" until a selection completes.
      if (epoch === this.epoch) this.patchMe((me) => ({ ...me, profile: null }));
      throw err;
    }
  }

  /**
   * Reloads `/auth/me` (after plan, profile or account changes). Never rejects: resolves null when signed out
   * or when the request failed (the current state is kept).
   */
  async refreshMe(): Promise<Me | null> {
    if (this.getSnapshot().status !== 'signedIn') return null;
    const epoch = this.epoch;
    const seq = ++this.meSeq;
    try {
      const me = await this.api.auth.me();
      if (epoch === this.epoch && seq === this.meSeq && this.getSnapshot().status === 'signedIn') {
        this.setState({ status: 'signedIn', me });
      }
      return me;
    } catch (err) {
      if (isApiError(err, 'unauthorized')) await this.handleSessionExpired();
      return null;
    }
  }

  /** Finishes a sign-in whose tokens are already stored (TV sign-in by code). */
  completeSignIn(): Promise<Me> {
    return this.loadMe(++this.epoch);
  }

  /** Applies a local change to `me` (e.g. the account returned by `PATCH /auth/account`). */
  patchMe(update: (me: Me) => Me): void {
    const state = this.getSnapshot();
    if (state.status !== 'signedIn') return;
    ++this.meSeq; // an older in-flight refresh must not undo the patch
    this.setState({ status: 'signedIn', me: update(state.me) });
  }

  /**
   * Wire to `ApiClientOptions.onSessionExpired` (`createAppClient` does). Signs out only when the refresh was
   * really rejected — the api-client clears the tokens then; after a network failure they are kept and the
   * session survives.
   */
  async handleSessionExpired(): Promise<void> {
    if (this.getSnapshot().status !== 'signedIn') return;
    if (!(await this.tokensCleared())) return;
    if (this.getSnapshot().status !== 'signedIn') return;
    ++this.epoch;
    this.setState({ status: 'signedOut', reason: 'expired' });
  }

  /**
   * Wire to `ApiClientOptions.onTokens` (`createAppClient` does). Keeps the UI on the identity the server
   * serves: in cookie mode every tab of a browser shares one server session, and a profile picked (or deleted)
   * in another tab arrives with this tab's next token refresh. The session then goes back to "Who's watching?"
   * instead of showing one profile while the catalog is served for another (a kids profile must never browse
   * on an adult token); another account reloads `/auth/me`. Tokens that are not readable JWTs are ignored.
   */
  handleTokens(tokens: StoredTokens): void {
    if (this.issuing > 0) return;
    const state = this.getSnapshot();
    if (state.status !== 'signedIn') return;
    const identity = readAccessTokenIdentity(tokens.accessToken);
    if (!identity) return;
    if (identity.userId !== state.me.user.id) {
      void this.refreshMe();
    } else if (state.me.profile && identity.profileId !== state.me.profile.id) {
      this.patchMe((me) => ({ ...me, profile: null }));
    }
  }

  /**
   * Wire to `ApiClientOptions.recover` (`createAppClient` does). The server answers account, billing, TV-code and
   * admin requests with 403 `restricted_profile` from a kids or teen profile, but also — failing closed — when the
   * access token names a profile that was deleted, or PIN-locked, on another device since (the session itself then
   * has no profile selected any more). While this session shows no restricted profile, such a refusal comes from a
   * stale token: this replaces the token once (a refreshed one carries the session's current selection), reloads
   * `/auth/me`, and resolves true so the request is sent once more — unless the session now shows a restricted
   * profile (e.g. the profile was made a kids profile elsewhere), whose refusal stands. Requests refused with the
   * same token while a run is in flight share it, and the api-client retries a request at most once, so a refusal
   * that persists reaches the caller after one re-read. A settled run is not reused: after a refresh that failed
   * without ending the session (offline, or a proxy answering 502/503/429 while the server restarts) the next
   * refusal of the still-stored token tries again, and one that arrives after a successful run only re-reads
   * `/auth/me` (its token was replaced already). The refusal stands when the session signed out or in, or another
   * profile was picked, after the request was sent (the api-client does not even ask then:
   * `HttpClient.tokenGeneration`) or while the refresh was in flight, and when the refused token is another
   * account's than the session's: a refused request is never sent again as another account or profile. A
   * profile selection that failed (wrong PIN) changed nothing and does not count.
   */
  recoverRefusedProfile(error: unknown, accessToken: string | null): Promise<boolean> {
    if (!isRestrictedProfileError(error) || !accessToken || !this.mayRecoverRefusal(accessToken)) {
      return Promise.resolve(false);
    }
    if (this.recovery?.accessToken === accessToken) return this.recovery.retry;
    const recovery = { accessToken, retry: this.recoverFrom(accessToken) };
    this.recovery = recovery;
    const settled = () => {
      if (this.recovery === recovery) this.recovery = null;
    };
    void recovery.retry.then(settled, settled);
    return recovery.retry;
  }

  /** Stops listening to cross-tab storage events. */
  destroy(): void {
    this.unsubscribeStorage();
  }

  // ---- internals ------------------------------------------------------------------------------------------

  private async runBootstrap(): Promise<SessionState> {
    const epoch = ++this.epoch;
    if (this.getSnapshot().status === 'error') this.setState(LOADING_SESSION);
    try {
      const tokens = await this.api.http.tokens.get();
      if (!tokens.accessToken) {
        if (this.api.http.usesCookieRefresh) {
          // Nobody signed in from this browser: no cookie to refresh with, so do not ask (it would answer 401).
          if (!this.mayHaveCookieSession())
            return this.apply(epoch, { status: 'signedOut', reason: 'initial' });
          // Rejects with an ApiError when the cookie is missing, expired or revoked; network errors are TypeErrors.
          await this.api.auth.refresh();
        } else if (!tokens.refreshToken || !(await this.api.http.refresh())) {
          // The single-flight refresh clears the stored tokens when the server rejects them, not when offline.
          return (await this.tokensCleared())
            ? this.apply(epoch, { status: 'signedOut', reason: 'initial' })
            : this.apply(epoch, { status: 'error', error: new Error('The server could not be reached') });
        }
      }
      // With a stored access token, an expired one is refreshed transparently on the first 401.
      const me = await this.api.auth.me();
      return this.apply(epoch, { status: 'signedIn', me });
    } catch (err) {
      const rejected =
        !isTransientError(err) && (!isApiError(err, 'unauthorized') || (await this.tokensCleared()));
      if (!rejected) return this.apply(epoch, { status: 'error', error: err });
      if (epoch === this.epoch) await this.api.http.clearTokens().catch(noop);
      return this.apply(epoch, { status: 'signedOut', reason: 'initial' });
    }
  }

  /**
   * Signed in, the session shows no restricted profile (where the server's refusal is expected), and the refused
   * token (when readable) is this account's — not one of an account signed out of since, e.g. in another tab of a
   * browser sharing the refresh cookie.
   */
  private mayRecoverRefusal(refused: string): boolean {
    const state = this.getSnapshot();
    if (state.status !== 'signedIn' || isRestrictedProfile(state)) return false;
    const identity = readAccessTokenIdentity(refused);
    return !identity || identity.userId === state.me.user.id;
  }

  private async recoverFrom(refused: string): Promise<boolean> {
    // Equal to the refused request's: the api-client asks only while it is unchanged.
    const generation = this.api.http.tokenGeneration;
    const { accessToken } = await this.api.http.tokens.get();
    // Replaces the refused token, unless a refresh did meanwhile.
    if (accessToken === refused && !(await this.api.http.refresh())) {
      // The session ended meanwhile (the refresh was rejected): signed out, like any other request would find.
      await this.handleSessionExpired();
      return false;
    }
    // Signed out or in, or another profile picked, meanwhile: the refusal belongs to the earlier identity, and that
    // transition loads `/auth/me` itself (re-reading it here could show an older answer over the new selection).
    // A selection that failed (wrong PIN) stored nothing and does not count.
    if (generation !== this.api.http.tokenGeneration) return false;
    await this.refreshMe();
    return this.mayRecoverRefusal(refused);
  }

  private async loadMe(epoch: number): Promise<Me> {
    const me = await this.api.auth.me();
    if (epoch === this.epoch) {
      ++this.meSeq;
      this.bootstrapped = true;
      this.setState({ status: 'signedIn', me });
    }
    return me;
  }

  private async issuingTokens<T>(issue: () => Promise<T>): Promise<T> {
    this.issuing++;
    try {
      return await issue();
    } finally {
      this.issuing--;
    }
  }

  /** `api.auth.logout()` clears the stored tokens when it settles: a sign-in must not store its tokens before. */
  private async signOutSettled(): Promise<void> {
    while (this.signingOut) await this.signingOut;
  }

  private apply(epoch: number, state: SessionState): SessionState {
    if (epoch !== this.epoch) return this.getSnapshot();
    this.setState(state);
    return state;
  }

  /** `TokenStorage.mayHaveSession`; "maybe" when the storage cannot tell. */
  private mayHaveCookieSession(): boolean {
    const tokens = this.api.http.tokens;
    if (!(tokens instanceof PersistentTokenStore) || !tokens.storage.mayHaveSession) return true;
    try {
      return tokens.storage.mayHaveSession();
    } catch {
      return true;
    }
  }

  private async tokensCleared(): Promise<boolean> {
    const tokens = await this.api.http.tokens.get();
    return !tokens.accessToken && !tokens.refreshToken;
  }

  private onStorageEvent(tokens: PersistentTokenStore, event: 'cleared' | 'updated'): void {
    const status = this.getSnapshot().status;
    if (event === 'cleared') {
      tokens.forget();
      if (status === 'signedIn') {
        ++this.epoch;
        this.setState({ status: 'signedOut', reason: 'signed_out' });
      }
    } else if (status === 'signedOut') {
      void tokens.reload().then(() => this.bootstrap({ force: true }));
    }
  }
}
