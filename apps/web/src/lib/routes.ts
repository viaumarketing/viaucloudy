/** Every route of the web app in one place (links, redirects, guards). */
export const routes = {
  home: '/',
  signup: '/signup',
  /** An invite link: `${publicUrl}/invite/<code>` (made in the admin dashboard). */
  invite: (code: string) => `/invite/${encodeURIComponent(code)}`,
  /** Signed in, but the account has no access level yet. */
  noAccess: '/no-access',
  login: '/login',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  account: '/account',
  accountProfiles: '/account/profiles',
  accountDevices: '/account/devices',
  activate: '/activate',
  setup: '/setup',
  about: '/about',
  terms: '/legal/terms',
  privacy: '/legal/privacy',
  help: '/help',

  profiles: '/profiles',
  manageProfiles: '/profiles?manage=1',
  browse: '/browse',
  shows: '/browse/shows',
  movies: '/browse/movies',
  newAndPopular: '/browse/new',
  genre: (id: string) => `/browse/genre/${encodeURIComponent(id)}`,
  myList: '/my-list',
  search: '/search',
  title: (id: string) => `/title/${encodeURIComponent(id)}`,
  person: (id: string) => `/person/${encodeURIComponent(id)}`,
  watch: (titleId: string) => `/watch/${encodeURIComponent(titleId)}`,
  kids: '/kids',

  admin: '/admin',
  adminLibraries: '/admin/libraries',
  adminLibrary: (id: string) => `/admin/libraries/${encodeURIComponent(id)}`,
  adminTitles: '/admin/titles',
  adminTitle: (id: string) => `/admin/titles/${encodeURIComponent(id)}`,
  adminCollections: '/admin/collections',
  adminUsers: '/admin/users',
  adminUser: (id: string) => `/admin/users/${encodeURIComponent(id)}`,
  adminPlans: '/admin/plans',
  adminInvites: '/admin/invites',
  adminSessions: '/admin/sessions',
  adminJobs: '/admin/jobs',
  adminSettings: '/admin/settings',
  adminAudit: '/admin/audit',
} as const;

/** Pages for signing in / up: never a post-login destination, and expiry never redirects away from them. */
export const AUTH_PAGES: readonly string[] = [
  routes.login,
  routes.signup,
  routes.forgotPassword,
  routes.resetPassword,
  routes.setup,
];

/** Why a guard sent the user somewhere; shown as a friendly notice on the target page. */
export type Notice = 'signin_required' | 'session_expired' | 'access_required' | 'profile_required' | 'welcome';

export const NOTICE_MESSAGES: Record<Notice, { title: string; body: string }> = {
  signin_required: {
    title: 'Sign in to continue',
    body: 'That page is only available to signed-in members.',
  },
  session_expired: {
    title: 'Your session expired',
    body: 'For your security you were signed out. Sign in again to pick up where you left off.',
  },
  access_required: {
    title: 'You don’t have access yet',
    body: 'Your account can’t watch anything on this server right now. Ask the server owner to give you access.',
  },
  profile_required: { title: 'Who is watching?', body: 'Choose a profile to continue.' },
  welcome: {
    title: 'Welcome!',
    body: 'Your account is ready. The server owner still needs to give you access before you can watch.',
  },
};

/** `/browse?x=1#y` → `/browse`. */
export const pathOnly = (path: string): string => path.split(/[?#]/, 1)[0] ?? path;

/** Routes of the streaming app: they need access (or staff) and a selected profile. */
const WATCH_PREFIXES = ['/browse', '/my-list', '/search', '/title', '/person', '/watch', '/kids'];

export const isWatchPath = (path: string): boolean => {
  const p = normalizedPath(path) ?? pathOnly(path);
  return WATCH_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
};

/** Own keys only: `?notice=toString` / `__proto__` must not pass as a notice (`in` walks the prototype chain). */
export const isNotice = (value: unknown): value is Notice =>
  typeof value === 'string' && Object.hasOwn(NOTICE_MESSAGES, value);

const SAFE_NEXT_BASE = 'http://next.invalid';

/** `/a/./b/../login/` → `/a/login` (how the browser resolves it), without a trailing slash. */
function normalizedPath(value: string): string | null {
  try {
    const url = new URL(value, SAFE_NEXT_BASE);
    if (url.origin !== SAFE_NEXT_BASE) return null;
    return url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  } catch {
    return null;
  }
}

/** Same-origin paths that are not pages of this app (the media server's API behind the same origin). */
const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/');

/**
 * Validates a `?next=` value: same-origin absolute paths only (no `//host`, no `/\host`, no schemes, no control
 * characters), never an auth page — also not one reached through `.`/`..` segments or a trailing slash — which
 * would loop, and never an `/api/…` endpoint (not a page). Returns null when unusable.
 */
export function safeNext(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const path = normalizedPath(value);
  if (!path || path.startsWith('//') || AUTH_PAGES.includes(path) || isApiPath(path)) return null;
  return value;
}

/** `path?next=…&notice=…` (omits empty values). */
export function withParams(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const qs = query.toString();
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path;
}

export const loginHref = (next?: string | null, notice?: Notice | null) =>
  withParams(routes.login, { next: safeNext(next) && next !== routes.home ? next : null, notice });

export const firstParam = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** Props Next passes to a page (Next 16: a Promise). */
export interface PageSearchParams {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}
