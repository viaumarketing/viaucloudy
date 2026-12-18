import {
  isRestrictedProfile as profileIsRestricted,
  type Me,
  type MeUser,
  type Profile,
} from '@vyntrix/contracts';

/** Why the session is signed out — lets UIs say "Your session expired" instead of a bare sign-in form. */
export type SignedOutReason = 'initial' | 'signed_out' | 'expired';

export type SessionState =
  /** Bootstrapping: restoring tokens / cookie refresh and loading `/auth/me`. */
  | { status: 'loading' }
  | { status: 'signedOut'; reason: SignedOutReason }
  | { status: 'signedIn'; me: Me }
  /**
   * The server could not be reached while restoring a saved session. Tokens are kept; call
   * `session.bootstrap()` to retry (show "Can't reach <server>" with a retry button).
   */
  | { status: 'error'; error: unknown };

export type SessionStatus = SessionState['status'];

export const LOADING_SESSION: SessionState = Object.freeze({ status: 'loading' });

/** Everything UIs usually need to know about the session, derived from `SessionState`. */
export interface SessionView {
  state: SessionState;
  status: SessionStatus;
  isLoading: boolean;
  isSignedIn: boolean;
  me: Me | null;
  user: MeUser | null;
  profile: Profile | null;
  profileId: string | null;
  /** Signed in but no profile selected yet → show "Who's watching?". */
  needsProfile: boolean;
  /** Has access (an access level, or staff): may browse and play the catalog. */
  isEntitled: boolean;
  /** Owner or admin: may open the admin dashboard. */
  isStaff: boolean;
  isOwner: boolean;
  isKidsProfile: boolean;
  /**
   * A restricted profile is selected — a kids profile or one below 18+ (e.g. a teen's 13+). The server refuses
   * adding/deleting/editing other profiles, loosening the own restrictions, approving TV sign-in codes, billing
   * changes and the admin API from such sessions (403 `forbidden`, see `isRestrictedProfileError`): hide those
   * controls.
   */
  isRestrictedProfile: boolean;
}

export const getMe = (state: SessionState): Me | null => (state.status === 'signedIn' ? state.me : null);

export const needsProfile = (state: SessionState): boolean =>
  state.status === 'signedIn' && state.me.profile === null;

export const isStaff = (state: SessionState): boolean => {
  const me = getMe(state);
  return !!me && (me.user.role === 'owner' || me.user.role === 'admin' || me.entitlements.isStaff);
};

export const isEntitled = (state: SessionState): boolean => {
  const me = getMe(state);
  return !!me && (me.entitlements.active || me.entitlements.isStaff);
};

export const isKidsProfile = (state: SessionState): boolean => getMe(state)?.profile?.isKids === true;

/** See `SessionView.isRestrictedProfile`. False without a selected profile (an account-level session). */
export const isRestrictedProfile = (state: SessionState): boolean => {
  const profile = getMe(state)?.profile;
  return !!profile && profileIsRestricted(profile);
};

const views = new WeakMap<SessionState, SessionView>();

/** Derived view of a session state (memoised per state object, so it is referentially stable). */
export function deriveSession(state: SessionState): SessionView {
  const cached = views.get(state);
  if (cached) return cached;
  const me = getMe(state);
  const view: SessionView = {
    state,
    status: state.status,
    isLoading: state.status === 'loading',
    isSignedIn: state.status === 'signedIn',
    me,
    user: me?.user ?? null,
    profile: me?.profile ?? null,
    profileId: me?.profile?.id ?? null,
    needsProfile: needsProfile(state),
    isEntitled: isEntitled(state),
    isStaff: isStaff(state),
    isOwner: me?.user.role === 'owner',
    isKidsProfile: isKidsProfile(state),
    isRestrictedProfile: isRestrictedProfile(state),
  };
  views.set(state, view);
  return view;
}
