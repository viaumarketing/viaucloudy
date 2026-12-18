import { isRefreshRejection, type ApiClient, type ApiError, type StoredTokens } from '@vyntrix/api-client';
import type { AuthTokens, Me } from '@vyntrix/contracts';
import { ExternalStore } from '../lib/externalStore';
import { isApiError, isRestrictedProfileError } from '../lib/errors';
import { isRestrictedProfile, LOADING_SESSION, type SessionState } from './state';
import { readAccessTokenIdentity } from './tokenClaims';
import { PersistentTokenStore } from './tokenStorage';

export interface SignInInput {
  email: string;
  password: string;
}

export interface SignUpInput extends SignInInput {
  displayName?: string;
  /** The code of an invite link: lets the person in when sign-ups are closed, and gives the invite's access. */
  inviteCode?: string;
}

export type ProfileSelectionFailure = 'pin_required' | 'invalid_pin' | 'rate_limited';

export type SelectProfileResult =
  | { ok: true; me: Me }
  /** `error`: the API answer, e.g. for `rate_limited` its message (which limit) and wait — see `rateLimitMessage`. */
  | { ok: false; reason: ProfileSelectionFailure; error?: ApiError }
  /**
   * A sign-out, a sign-in, another profile selection (or the end of the session) came while this selection was on
   * its way: its tokens were dropped, or its `/auth/me` is not shown. Nothing to report: the newer change decides
   * what the session shows.
   */
  | { ok: false; reason: 'superseded' };

const SUPERSEDED: Extract<SelectProfileResult, { reason: 'superseded' }> = {
  ok: false,
  reason: 'superseded',
};

const noop = () => undefined;

/**
 * Framework-agnostic session state machine (`loading` → `signedOut` | `signedIn` | `error`). Subscribe with
 * `useSyncExternalStore(store.subscribe, store.getSnapshot)` — or use the React hooks in this package.
 *
 * Every transition bumps an epoch; async work started under an older epoch never overwrites newer state (a
 * slow `/auth/me` cannot resurrect a session the user just signed out of, or show the previous profile). The epoch
 * orders what the session shows; which tokens are stored, and which requests may be sent again, is ordered by the
 * api-client (`HttpClient.tokenGeneration`, and `HttpClient.changeIdentity`, through which this store runs its
 * sign-in, sign-up, sign-out and profile selection). A profile selection checks both before storing its tokens.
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
  /** Tokens were issued while `issuing`: the session is checked against the stored tokens once none is in flight. */
  private tokensWhileIssuing = false;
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
    return this.issuingTokens(async () => {
      await this.api.http.changeIdentity(() =>
        this.api.auth.login({ email: input.email, password: input.password }),
      );
      return this.loadMe(epoch);
    });
  }

  /** Creates the account (the first account on a server becomes its owner) and signs in. */
  async signUp(input: SignUpInput): Promise<Me> {
    const epoch = ++this.epoch;
    await this.signOutSettled();
    return this.issuingTokens(async () => {
      await this.api.http.changeIdentity(() =>
        this.api.auth.register({
          email: input.email,
          password: input.password,
          ...(input.displayName ? { displayName: input.displayName } : {}),
          ...(input.inviteCode ? { inviteCode: input.inviteCode } : {}),
        }),
      );
      return this.loadMe(epoch);
    });
  }

  /** Signs out immediately in the UI; revokes the server session in the background (tokens are always cleared). */
  async signOut(): Promise<void> {
    ++this.epoch;
    this.bootstrapped = true;
    this.setState({ status: 'signedOut', reason: 'signed_out' });
    const logout = this.api.http.changeIdentity(() => this.api.auth.logout()).then(noop, noop);
    this.signingOut = logout;
    await logout;
    if (this.signingOut === logout) this.signingOut = null;
  }

  /**
   * "Who's watching?": selects a profile (with its PIN when locked) and reloads `/auth/me`. PIN problems are
   * returned, not thrown, so a PIN pad can react; other errors reject. The tokens it is answered with are stored only
   * if, while the answer was on its way, no sign-out, sign-in or other selection was made (and the session did not
   * end: the session's epoch) and no other tokens were stored or cleared (`tokenGeneration`, taken before it is sent:
   * also those of a sign-in or sign-out started before it); otherwise they are dropped and it resolves `superseded`,
   * as it does when such a change comes while its `/auth/me` is on its way. So a selection answered late never sends
   * the requests of an account (or a sign-in) signed in since as the previous one, never mixes its access token with
   * a newer sign-in's refresh token, and never leaves the profile picked after it (e.g. a kids profile) on its token.
   * A dropped answer still switched the server's session: see `droppedSelection`. It runs as an identity change
   * (`HttpClient.changeIdentity`) until its tokens are stored or dropped.
   */
  async selectProfile(profileId: string, options: { pin?: string } = {}): Promise<SelectProfileResult> {
    const epoch = ++this.epoch;
    const input = { profileId, ...(options.pin ? { pin: options.pin } : {}) };
    return this.issuingTokens(async (): Promise<SelectProfileResult> => {
      const unstored = await this.api.http.changeIdentity(() => this.storeSelection(input, epoch));
      if (unstored) return unstored;
      try {
        const me = await this.loadMe(epoch);
        return epoch === this.epoch ? { ok: true, me } : SUPERSEDED;
      } catch (err) {
        if (epoch !== this.epoch) return SUPERSEDED;
        // The stored token now carries the new profile: never keep showing (and caching catalog data for) the
        // previous one — fall back to "Who's watching?" until a selection completes.
        this.patchMe((me) => ({ ...me, profile: null }));
        throw err;
      }
    });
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
   * really rejected (401, 403 `account_disabled`) — the api-client clears the tokens then; after any other failure
   * (offline, 5xx, 429, another 4xx) they are kept and the session survives.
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
   * on an adult token); another account reloads `/auth/me` (see `followAccount`). Tokens that are not readable
   * JWTs are ignored. While a sign-in or profile selection is in flight, the tokens it stores are followed by its
   * own `/auth/me`; once the last one has settled (also when it failed), the session is checked against the stored
   * tokens, so tokens a refresh brought meanwhile (another tab's account or profile) are followed all the same.
   */
  handleTokens(tokens: StoredTokens): void {
    if (this.issuing > 0) {
      this.tokensWhileIssuing = true;
      return;
    }
    const state = this.getSnapshot();
    if (state.status !== 'signedIn') return;
    const identity = readAccessTokenIdentity(tokens.accessToken);
    if (!identity) return;
    if (identity.userId !== state.me.user.id) {
      void this.followAccount(tokens.accessToken, identity.userId);
    } else if (state.me.profile && identity.profileId !== state.me.profile.id) {
      this.patchMe((me) => ({ ...me, profile: null }));
    }
  }

  /**
   * Wire to `ApiClientOptions.recover` (`createAppClient` does). The server answers account, billing, TV-code and
   * admin requests with 403 `restricted_profile` from a kids or teen profile, but also — failing closed — when the
   * access token names a profile that was deleted, or PIN-locked, on another device since (the session itself then
   * has no profile selected any more). While this session is signed in and shows no restricted profile, such a
   * refusal comes from a stale token: this replaces the token once (a refreshed one carries the session's current
   * selection), reloads `/auth/me`, and resolves true so the request is sent once more — unless the re-read shows a
   * restricted profile (e.g. the profile was made a kids profile elsewhere) or fails, and then the refusal stands. It
   * also stands while the session is loading or could not be loaded: nothing tells it apart then. Requests refused
   * with the same token while a run is in flight share it, and the api-client retries a request at most once, so a
   * refusal that persists reaches the caller after one re-read. A settled run is not reused: after a refresh that
   * failed without ending the session (offline, 5xx, 429 or another 4xx while the server restarts) the next refusal
   * of the still-stored token tries again, and one that arrives after a successful run only re-reads `/auth/me` (its
   * token was replaced already).
   *
   * Whatever this resolves, the api-client sends the request again only as the account it was sent for (the `sub` of
   * both tokens, read locally) and only while this client signed neither in nor out and switched no profile since,
   * nor has such a change on its way (`HttpClient.tokenGeneration` and `HttpClient.changeIdentity`, through which
   * this store runs its own; it does not even ask then, and this run stops early when the generation changes
   * meanwhile). A refresh that brings another account (cookie mode: another tab of the browser signed in as someone
   * else) is followed by `handleTokens`, and the refusal stands. In cookie mode a profile picked in another tab is
   * followed: the request is sent again as that profile of the same account, and the server checks it again. A
   * profile selection that failed (wrong PIN) changed nothing and does not count once it has settled. `accessToken`
   * is always readable: the api-client asks for no other.
   */
  recoverRefusedProfile(error: unknown, accessToken: string): Promise<boolean> {
    const state = this.getSnapshot();
    if (!isRestrictedProfileError(error)) return Promise.resolve(false);
    // A restricted profile's refusal is expected; without a loaded session it cannot be told apart.
    if (state.status !== 'signedIn' || isRestrictedProfile(state)) return Promise.resolve(false);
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

  /**
   * `selectProfile` up to its tokens: sends the selection and stores what it is answered with (see `selectProfile`).
   * Resolves null once they are stored; otherwise what the selection resolves (a PIN problem, or `superseded`).
   */
  private async storeSelection(
    input: { profileId: string; pin?: string },
    epoch: number,
  ): Promise<Exclude<SelectProfileResult, { ok: true }> | null> {
    // Taken before it is sent: tokens stored or cleared from now on are newer than its answer.
    const generation = this.api.http.tokenGeneration;
    let tokens: AuthTokens;
    try {
      tokens = await this.api.auth.selectProfile(input, { store: false });
    } catch (err) {
      if (isApiError(err, 'profile_pin_required')) return { ok: false, reason: 'pin_required' };
      if (isApiError(err, 'invalid_pin')) return { ok: false, reason: 'invalid_pin' };
      if (isApiError(err, 'rate_limited')) return { ok: false, reason: 'rate_limited', error: err };
      throw err;
    }
    // No await between this check and the store, which counts in `tokenGeneration` at once and is written before
    // any store or clear started after it (`HttpClient` writes one at a time).
    if (epoch !== this.epoch || generation !== this.api.http.tokenGeneration) {
      await this.droppedSelection(tokens).catch(noop);
      return SUPERSEDED;
    }
    await this.api.http.storeTokens(tokens);
    return null;
  }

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
          try {
            await this.api.auth.refresh();
          } catch (err) {
            // Only the server's rejection (cookie missing, expired or revoked: 401; 403 `account_disabled`) means
            // there is no session; offline, 5xx, 429 or another 4xx (a proxy while the server restarts) is retried.
            if (!isRefreshRejection(err)) return this.apply(epoch, { status: 'error', error: err });
            return this.signedOutInitially(epoch);
          }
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
      // Only the server's rejection of the session signs out, as after a refresh (`isRefreshRejection`): a 401 the
      // refresh could not get past (it was rejected and the tokens are gone), or 403 `account_disabled`. Offline, 5xx,
      // 429 or another 4xx (a proxy while the server restarts, a rate limit) keeps the stored sign-in for the retry.
      const rejected = isRefreshRejection(err) && (err.status !== 401 || (await this.tokensCleared()));
      if (!rejected) return this.apply(epoch, { status: 'error', error: err });
      return this.signedOutInitially(epoch);
    }
  }

  /** The stored session was rejected: forgets it (also the web marker), shows the sign-in. */
  private async signedOutInitially(epoch: number): Promise<SessionState> {
    if (epoch === this.epoch) await this.api.http.clearTokens().catch(noop);
    return this.apply(epoch, { status: 'signedOut', reason: 'initial' });
  }

  private async recoverFrom(refused: string): Promise<boolean> {
    // Equal to the refused request's: the api-client asks only while it is unchanged.
    const generation = this.api.http.tokenGeneration;
    const { accessToken } = await this.api.http.tokens.get();
    // Replaces the refused token, unless a refresh did meanwhile.
    if (accessToken === refused && !(await this.api.http.refresh())) {
      // Signs out when the session ended meanwhile (the refresh was rejected), like any other request would find.
      await this.handleSessionExpired();
      return false;
    }
    // Signed out or in, or another profile picked, meanwhile: the refusal belongs to the earlier identity, and that
    // transition loads `/auth/me` itself (re-reading it here could show an older answer over the new selection).
    // A selection that failed (wrong PIN) stored nothing and does not count.
    if (generation !== this.api.http.tokenGeneration) return false;
    // Decided on what the server answers now, not on the snapshot (which may be older): a refusal stands when the
    // re-read fails or shows a restricted profile. Whether the request may go out again as the account the stored
    // token names (cookie mode: the refresh may bring another tab's account) is the api-client's to decide.
    const me = await this.refreshMe();
    return !!me && !isRestrictedProfile({ status: 'signedIn', me });
  }

  /**
   * `accessToken`, just stored, names another account (`account`) than the session shows (cookie mode: another
   * tab of the browser signed in as someone else): loads it. The session never keeps showing the previous account
   * (whose screens and caches would be filled with the other account's data): it shows the `/auth/me` answer read
   * with that token, also when `refreshMe` dropped it for a change made meanwhile to the previous account's session
   * (a `patchMe`, a later re-read that failed). Without an answer it goes to `error`, and the retry (`bootstrap()`)
   * loads the account of the stored tokens. Tokens stored after `accessToken` are followed by their own
   * `handleTokens`; an answer for the earlier ones is never shown. What stops it is the tokens, not the session's
   * epoch: a profile selection that stored nothing (a wrong PIN; another account's server session does not know the
   * profile) does not leave the previous account shown.
   */
  private async followAccount(accessToken: string | null, account: string): Promise<void> {
    const me = await this.refreshMe();
    const stored = (await this.api.http.tokens.get()).accessToken;
    const state = this.getSnapshot();
    // Signed out meanwhile (a sign-in since stored other tokens: below), or the account is shown already (this
    // answer, or a newer one, was applied).
    if (state.status !== 'signedIn' || state.me.user.id === account) return;
    if (me && stored === accessToken) {
      this.setState({ status: 'signedIn', me });
      return;
    }
    // Newer tokens: those of yet another account (or none: the expiry signs out) are followed by their own
    // `handleTokens`, and so are newer ones of this account when this run has an answer (for the earlier ones).
    if (me || readAccessTokenIdentity(stored)?.userId !== account) return;
    // No answer for this account's tokens. Also ends the chain when the server keeps refusing the tokens its
    // refreshes issue (each refused `/auth/me` refreshes, and each refresh follows its tokens again).
    ++this.epoch;
    this.setState({
      status: 'error',
      error: new Error('The signed-in account changed and could not be loaded'),
    });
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

  /**
   * The answer of a profile selection was dropped (`selectProfile`), but the server switched its session's profile
   * all the same: e.g. it handled this selection after the one made next, and its next refresh would bring this
   * profile. Unless no tokens are stored, or they are another account's (signed out and into it meanwhile), they are
   * replaced with what the server has selected now (`HttpClient.resyncTokens`; also while a sign-in made meanwhile
   * still loads `/auth/me`): the session follows it (`handleTokens`; back to "Who's watching?" if it differs), and a
   * request sent before with the token of the profile shown is never sent again as the dropped selection's.
   */
  private async droppedSelection(tokens: AuthTokens): Promise<void> {
    const stored = (await this.api.http.tokens.get()).accessToken;
    const dropped = readAccessTokenIdentity(tokens.accessToken)?.userId;
    const current = readAccessTokenIdentity(stored)?.userId;
    if (!stored || (dropped && current && dropped !== current)) return;
    if (!(await this.api.http.resyncTokens())) await this.handleSessionExpired();
  }

  /** Runs a sign-in or profile selection, `/auth/me` included (see `handleTokens`). */
  private async issuingTokens<T>(issue: () => Promise<T>): Promise<T> {
    this.issuing++;
    try {
      return await issue();
    } finally {
      if (--this.issuing === 0 && this.tokensWhileIssuing) {
        this.tokensWhileIssuing = false;
        this.followStoredTokens().catch(noop);
      }
    }
  }

  /** `handleTokens` for the tokens stored now. */
  private async followStoredTokens(): Promise<void> {
    this.handleTokens(await this.api.http.tokens.get());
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
