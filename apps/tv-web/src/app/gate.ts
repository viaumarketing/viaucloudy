import type { RouteName } from '../lib/router';

/**
 * Where the session sends the viewer: signed out → sign in, no profile → "Who's watching?", no membership →
 * the notice, otherwise browsing. Pure (unit tested); the app applies it on every session or route change.
 */
export interface GateInput {
  status: 'loading' | 'signedOut' | 'signedIn' | 'error';
  needsProfile: boolean;
  isEntitled: boolean;
}

const SIGNED_OUT_ROUTES: ReadonlySet<RouteName> = new Set(['signIn', 'signInEmail']);
/** Screens of the way in: once browsing is possible they forward to Home. */
const ENTRY_ROUTES: ReadonlySet<RouteName> = new Set(['signIn', 'signInEmail', 'noMembership', 'server', 'notFound']);

export const HOME_PATH = '/home';

export function gateRedirect(input: GateInput, route: RouteName): string | null {
  switch (input.status) {
    case 'loading':
    case 'error':
      return null;
    case 'signedOut':
      return SIGNED_OUT_ROUTES.has(route) ? null : '/sign-in';
    case 'signedIn':
      if (input.needsProfile) return route === 'profiles' ? null : '/profiles';
      if (!input.isEntitled) return route === 'noMembership' || route === 'profiles' ? null : '/no-membership';
      return ENTRY_ROUTES.has(route) ? HOME_PATH : null;
  }
}

/** Content routes worth coming back to after signing in / picking a profile (a deep link). */
export const DEEP_LINK_ROUTES: ReadonlySet<RouteName> = new Set(['title', 'person', 'watch', 'search', 'shows', 'movies', 'myList', 'settings']);

/**
 * What Back does once there is no previous screen: browsing screens other than Home go to Home — so does "Who's
 * watching?" opened to switch profiles while a profile is already watching —, every other first screen (Home, sign-in,
 * the profile choice after signing in, the membership notice) asks to leave the app, as Samsung and LG require.
 */
export function backFallback(input: GateInput, route: RouteName): 'home' | 'exit' {
  const browsing = input.status === 'signedIn' && !input.needsProfile && input.isEntitled;
  if (!browsing || route === 'home') return 'exit';
  return 'home';
}

/**
 * A deep link opened before browsing was possible (signed out, no profile picked yet): once the viewer reaches Home
 * it is opened on top (the path to push); when the link itself is showing (the session was restored) it is done
 * (null); until then it is kept ('keep').
 */
export function followDeepLink(pending: string | null, input: GateInput, route: RouteName, currentPath: string): string | null | 'keep' {
  if (!pending) return null;
  const browsing = input.status === 'signedIn' && !input.needsProfile && input.isEntitled;
  if (!browsing) return 'keep';
  if (currentPath === pending) return null;
  if (route === 'home') return pending === HOME_PATH ? null : pending;
  return 'keep';
}
