/**
 * Where the session sends the viewer: signed out → sign in, no profile → "Who's watching?", no access →
 * the "waiting for access" screen, otherwise browsing. Pure (unit tested); the root layout applies it on every
 * session or route change.
 */
export interface GateInput {
  status: 'loading' | 'signedOut' | 'signedIn' | 'error';
  needsProfile: boolean;
  isEntitled: boolean;
}

export const HOME_PATH = '/home';
const SIGN_IN_PATHS = new Set(['/sign-in', '/sign-in/email']);
/** Screens of the signed-in flow before browsing. */
const ENTRY_PATHS = new Set(['/', '', '/sign-in', '/sign-in/email', '/no-access']);

export function gateRedirect(input: GateInput, pathname: string): string | null {
  switch (input.status) {
    case 'loading':
    case 'error':
      return null;
    case 'signedOut':
      return SIGN_IN_PATHS.has(pathname) ? null : '/sign-in';
    case 'signedIn':
      if (input.needsProfile) return pathname === '/profiles' ? null : '/profiles';
      if (!input.isEntitled) return pathname === '/no-access' || pathname === '/profiles' ? null : '/no-access';
      return ENTRY_PATHS.has(pathname) ? HOME_PATH : null;
  }
}
