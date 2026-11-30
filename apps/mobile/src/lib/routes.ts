/**
 * App routes, following the URL contract shared with the web app: /title/{id}, /watch/{titleId}?episode=&t=&from=,
 * /person/{id}, /search?q=. The same paths open the app from links (scheme://title/{id}) and on the web build.
 */
export interface WatchParams {
  episodeId?: string | null;
  /** Start position in seconds; 0 = from the beginning; omitted = resume where the profile left off. */
  t?: number | null;
  /** Where "close" returns to. */
  from?: string | null;
}

const enc = encodeURIComponent;

export const routes = {
  home: '/',
  newAndHot: '/new',
  search: (q?: string) => (q ? `/search?q=${enc(q)}` : '/search'),
  me: '/me',
  title: (id: string) => `/title/${enc(id)}`,
  person: (id: string) => `/person/${enc(id)}`,
  watch(titleId: string, { episodeId, t, from }: WatchParams = {}) {
    const query: string[] = [];
    if (episodeId) query.push(`episode=${enc(episodeId)}`);
    if (t != null && Number.isFinite(t) && t >= 0) query.push(`t=${Math.floor(t)}`);
    if (from) query.push(`from=${enc(from)}`);
    return `/watch/${enc(titleId)}${query.length ? `?${query.join('&')}` : ''}`;
  },
  settings: '/settings',
  devices: '/settings/devices',
  account: '/settings/account',
  about: '/settings/about',
  profiles: '/profiles',
  signIn: '/sign-in',
  server: '/server',
} as const;

/**
 * `from` values are app paths only: never another origin (`//host`, or `/\host`, which browsers read as `//host`),
 * no control characters, and never the player itself.
 */
export function safeFrom(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null;
  if (value.startsWith('/watch/')) return null;
  return value;
}

/**
 * An address from the server (legal documents, the web app's public URL, the brand's help page) that the app may
 * open in the browser: absolute http(s) only, so a misconfigured or hostile server cannot hand over
 * `javascript:` / `data:` / custom-scheme links. Returns the normalised URL or null.
 */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** `t` query value (seconds) → start position in ms, or undefined. */
export function startPositionFromParam(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined;
}

/** Paths a link can open inside the app (restored after sign-in / profile selection). */
export function isContentPath(path: string | null | undefined): path is string {
  return !!path && /^\/(title|person|watch|search)(\/|$|\?)/.test(path);
}

/** Names of the dynamic route segments (`title/[id]`, `person/[id]`, `watch/[titleId]`). */
const ROUTE_PARAMS = new Set(['id', 'titleId']);

/**
 * Rebuilds a link from expo-router's pathname + global params: the dynamic segments (`[id]`, `[titleId]`) are
 * already in the path, every other param becomes the query string (`/search?q=search` keeps its `q`).
 */
export function withQuery(pathname: string, params: Record<string, string | string[] | undefined>): string {
  const segments = new Set(
    pathname
      .split('/')
      .filter(Boolean)
      .map((s) => safeDecode(s)),
  );
  const query = Object.entries(params)
    .filter(([key, value]) => typeof value === 'string' && !(ROUTE_PARAMS.has(key) && segments.has(value)))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value as string)}`);
  return query.length ? `${pathname}?${query.join('&')}` : pathname;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * What to do with a link the app was opened with (kept while the session is restored, the viewer signs in or
 * picks a profile): `wait` until the viewer may watch and the profile picker has finished (it continues to Home
 * itself — opening the link from the picker would be undone by that), `drop` it when it is already on screen,
 * otherwise open it.
 */
export function followLink(
  target: string | null,
  state: { watching: boolean; pathname: string },
): 'wait' | 'drop' | { open: string } {
  if (!target) return 'drop';
  if (!state.watching || state.pathname === routes.profiles) return 'wait';
  if (target === state.pathname || target.startsWith(`${state.pathname}?`)) return 'drop';
  return { open: target };
}
