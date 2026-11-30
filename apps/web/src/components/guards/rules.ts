import type { SessionView } from '@viaucloudy/app-core';
import { isWatchPath, loginHref, pathOnly, routes, safeNext, withParams } from '@/lib/routes';

/**
 * What a route needs:
 *  - `account`: signed in (account pages, "Who's watching?", TV activation);
 *  - `watch`: signed in + an active plan (staff always) + a selected profile (the streaming app);
 *  - `staff`: signed in as owner/admin, not from a restricted (kids or below 18+) profile (admin dashboard).
 */
export type Requirement = 'account' | 'watch' | 'staff';

export type ForbiddenReason = 'not_staff' | 'restricted_profile';

export type GuardDecision =
  | { type: 'pending' }
  | { type: 'allow' }
  | { type: 'redirect'; to: string }
  | { type: 'forbidden'; reason: ForbiddenReason }
  | { type: 'unavailable'; error: unknown };

type SessionFacts = Pick<
  SessionView,
  'state' | 'isEntitled' | 'needsProfile' | 'isStaff' | 'isKidsProfile' | 'isRestrictedProfile'
>;

export interface DecideOptions {
  /**
   * Whether an explicit sign-out (`reason: 'signed_out'`) lands on the home page (default) or on the sign-in
   * page. <Guard> passes `false` when the page was opened after signing out (no signed-in session was seen
   * while it was mounted), so a later visit to a protected page still asks to sign in.
   */
  signedOutToHome?: boolean;
}

/**
 * Pure routing decision for a protected route. `path` is where the user is (pathname + search), used as `next`.
 *
 * Signed out → /login?next (with a notice; "session expired" after expiry) — except right after an explicit
 * sign-out, which lands on the home page. Watch routes check the plan before the profile: there is no point
 * picking a profile on an account that cannot play anything.
 */
export function decide(
  requirement: Requirement,
  session: SessionFacts,
  path: string,
  options: DecideOptions = {},
): GuardDecision {
  const { state } = session;
  if (state.status === 'loading') return { type: 'pending' };
  if (state.status === 'error') return { type: 'unavailable', error: state.error };
  if (state.status === 'signedOut') {
    if (state.reason === 'signed_out' && options.signedOutToHome !== false) {
      return { type: 'redirect', to: routes.home };
    }
    return {
      type: 'redirect',
      to: loginHref(path, state.reason === 'expired' ? 'session_expired' : 'signin_required'),
    };
  }

  if (requirement === 'account') return { type: 'allow' };

  if (requirement === 'staff') {
    if (!session.isStaff) return { type: 'forbidden', reason: 'not_staff' };
    // Restricted sessions are for watching only (the API refuses their profile and billing management too).
    if (session.isRestrictedProfile) return { type: 'forbidden', reason: 'restricted_profile' };
    return { type: 'allow' };
  }

  if (!session.isEntitled) {
    return {
      type: 'redirect',
      to: withParams(routes.plans, { notice: 'subscription_required', next: safeNext(path) }),
    };
  }
  if (session.needsProfile)
    return { type: 'redirect', to: withParams(routes.profiles, { next: safeNext(path) }) };
  if (session.isKidsProfile && pathOnly(path) === routes.browse) return { type: 'redirect', to: routes.kids };
  return { type: 'allow' };
}

/**
 * Where to go after signing in / up / picking a profile. A `next` outside the streaming app (account, admin,
 * activation, plans) is honoured as is; watch routes need a plan first, then a profile.
 */
export function postAuthDestination(
  session: Pick<SessionView, 'isEntitled' | 'needsProfile' | 'isKidsProfile'>,
  next?: string | null,
  options: { welcome?: boolean } = {},
): string {
  const target = safeNext(next);
  if (target && !isWatchPath(target)) return target;
  if (!session.isEntitled) {
    return withParams(routes.plans, {
      notice: options.welcome ? 'welcome' : 'subscription_required',
      next: target,
    });
  }
  if (session.needsProfile) return withParams(routes.profiles, { next: target });
  return target ?? (session.isKidsProfile ? routes.kids : routes.browse);
}

/** Home of the streaming app for the current profile. */
export const watchHome = (isKidsProfile: boolean) => (isKidsProfile ? routes.kids : routes.browse);
