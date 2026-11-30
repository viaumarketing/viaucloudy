/**
 * The app's navigation: a stack of screens (TVs have no address bar; the remote's Back pops the stack). Paths follow
 * the URL contract shared by every ViauCloudy client — `/title/{id}`, `/watch/{titleId}?episode=&t=&from=`,
 * `/person/{id}`, `/search?q=` — and are mirrored into `location.hash` (with `replaceState`, so the browser history
 * never competes with the remote's Back), which makes deep links and reloads work in the browser preview.
 *
 * Every stack entry has a `memory` (string map) where screens keep what should survive a visit to another screen:
 * the focused element (saved automatically when a screen is pushed on top), row positions, the selected season …
 * Pure (no React, no DOM besides the optional hash mirror): unit tested.
 */

export interface RouteEntry {
  /** Unique per visit (a screen opened twice has two entries). */
  readonly key: string;
  /** Path with query, e.g. `/watch/abc?episode=def&t=0`. */
  readonly path: string;
  readonly memory: Map<string, string>;
}

export type RouteName =
  | 'server'
  | 'signIn'
  | 'signInEmail'
  | 'noMembership'
  | 'profiles'
  | 'home'
  | 'shows'
  | 'movies'
  | 'search'
  | 'myList'
  | 'settings'
  | 'title'
  | 'person'
  | 'watch'
  | 'notFound';

export interface Route {
  name: RouteName;
  pathname: string;
  params: Record<string, string>;
  query: URLSearchParams;
}

const STATIC: Record<string, RouteName> = {
  '/server': 'server',
  '/sign-in': 'signIn',
  '/sign-in/email': 'signInEmail',
  '/no-membership': 'noMembership',
  '/profiles': 'profiles',
  '/home': 'home',
  '/shows': 'shows',
  '/movies': 'movies',
  '/search': 'search',
  '/my-list': 'myList',
  '/settings': 'settings',
};

const DYNAMIC: Array<[RegExp, RouteName, string]> = [
  [/^\/title\/([^/]+)$/, 'title', 'id'],
  [/^\/person\/([^/]+)$/, 'person', 'id'],
  [/^\/watch\/([^/]+)$/, 'watch', 'titleId'],
];

export function parseRoute(path: string): Route {
  const [rawPathname = '/', search = ''] = path.split('?', 2) as [string, string?];
  const pathname = rawPathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(search);
  const fixed = STATIC[pathname];
  if (fixed) return { name: fixed, pathname, params: {}, query };
  for (const [pattern, name, param] of DYNAMIC) {
    const match = pattern.exec(pathname);
    if (match) {
      let value = match[1]!;
      try {
        value = decodeURIComponent(value);
      } catch {
        // Keep the raw segment.
      }
      return { name, pathname, params: { [param]: value }, query };
    }
  }
  return { name: 'notFound', pathname, params: {}, query };
}

/** Builders for the shared URL contract. */
export const paths = {
  home: '/home',
  title: (id: string) => `/title/${encodeURIComponent(id)}`,
  person: (id: string) => `/person/${encodeURIComponent(id)}`,
  search: (q?: string) => (q ? `/search?q=${encodeURIComponent(q)}` : '/search'),
  watch: (titleId: string, opts: { episodeId?: string | null; t?: number | null; from?: string | null } = {}) => {
    const params = new URLSearchParams();
    if (opts.episodeId) params.set('episode', opts.episodeId);
    if (opts.t != null && Number.isFinite(opts.t)) params.set('t', String(Math.max(0, Math.floor(opts.t))));
    if (opts.from) params.set('from', opts.from);
    const query = params.toString();
    return `/watch/${encodeURIComponent(titleId)}${query ? `?${query}` : ''}`;
  },
};

/** The browse sections reachable from the navigation rail (switching between them replaces, never stacks). */
export const SECTION_ROUTES: ReadonlySet<RouteName> = new Set(['home', 'shows', 'movies', 'search', 'myList', 'settings']);

type Listener = () => void;

export interface RouterOptions {
  initialPath?: string;
  /** Returns the focused element's key; saved into the screen's memory when another screen is pushed on top. */
  captureFocus?: () => string | null | undefined;
  /** Mirrors the current path somewhere (the browser: `location.hash`). */
  onChange?: (path: string) => void;
}

let keySeq = 0;
const entry = (path: string): RouteEntry => ({ key: `r${++keySeq}`, path, memory: new Map() });

export class Router {
  private stack: RouteEntry[];
  private listeners = new Set<Listener>();
  private readonly options: RouterOptions;

  constructor(options: RouterOptions = {}) {
    this.options = options;
    this.stack = [entry(options.initialPath || '/')];
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The current entry (stable object until the stack changes). */
  getCurrent = (): RouteEntry => this.stack[this.stack.length - 1]!;

  get depth(): number {
    return this.stack.length;
  }

  get entries(): readonly RouteEntry[] {
    return this.stack;
  }

  /** Opens a screen on top; the current screen remembers its focus. */
  push(path: string): void {
    const current = this.getCurrent();
    if (current.path === path) return;
    const focus = this.options.captureFocus?.();
    if (focus) current.memory.set('focus', focus);
    this.stack = [...this.stack, entry(path)];
    this.emit();
  }

  /** Swaps the current screen (browse sections, a player moving to the next episode). */
  replace(path: string, opts: { keepMemory?: boolean } = {}): void {
    const current = this.getCurrent();
    if (current.path === path) return;
    const next = entry(path);
    if (opts.keepMemory) for (const [k, v] of current.memory) next.memory.set(k, v);
    this.stack = [...this.stack.slice(0, -1), next];
    this.emit();
  }

  /** Returns to the previous screen; false when this is the first one. */
  back(): boolean {
    if (this.stack.length <= 1) return false;
    this.stack = this.stack.slice(0, -1);
    this.emit();
    return true;
  }

  /** Goes back to the nearest entry matching `predicate` (true when found), dropping everything above it. */
  backTo(predicate: (route: Route) => boolean): boolean {
    for (let i = this.stack.length - 2; i >= 0; i--) {
      if (predicate(parseRoute(this.stack[i]!.path))) {
        this.stack = this.stack.slice(0, i + 1);
        this.emit();
        return true;
      }
    }
    return false;
  }

  /** Starts over with one screen (sign-in, profile switch, the session gate). */
  reset(path: string): void {
    if (this.stack.length === 1 && this.getCurrent().path === path) return;
    this.stack = [entry(path)];
    this.emit();
  }

  private emit(): void {
    this.options.onChange?.(this.getCurrent().path);
    for (const listener of [...this.listeners]) listener();
  }
}

/** The path in `location.hash` (`#/title/abc` → `/title/abc`), or null. */
export function pathFromHash(hash: string): string | null {
  const raw = hash.replace(/^#/, '');
  return raw.startsWith('/') ? raw : null;
}
