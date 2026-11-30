/**
 * A fake ViauCloudy API for tests: a route table answered through an injected `fetch`. Every request is
 * recorded. Later `on()` routes take precedence over earlier ones; `once()` routes are used a single time
 * before the persistent ones. Unmatched requests answer 404 `not_found` and are listed in `unmatched`.
 */
export interface FakeRequest {
  method: string;
  /** Path below `/api/v1`, e.g. `/auth/me`. */
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  credentials?: RequestCredentials;
  keepalive?: boolean;
}

export interface FakeReply {
  readonly __reply: true;
  status: number;
  body: unknown;
}

export type RouteHandler = (req: FakeRequest, params: Record<string, string>) => unknown;

interface Route {
  method: string;
  regex: RegExp;
  keys: string[];
  handler: RouteHandler;
  once: boolean;
}

export const reply = (body: unknown, status = 200): FakeReply => ({ __reply: true, status, body });

export const apiError = (status: number, code: string, details?: unknown, message = code): FakeReply =>
  reply({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);

/** Makes the handler reject like `fetch` does when the server is unreachable. */
export const networkFailure = (): never => {
  throw new TypeError('Failed to fetch');
};

const isReply = (value: unknown): value is FakeReply =>
  typeof value === 'object' && value !== null && (value as FakeReply).__reply === true;

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_m, key: string) => {
    keys.push(key);
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${source}$`), keys };
}

export class FakeServer {
  readonly calls: FakeRequest[] = [];
  readonly unmatched: FakeRequest[] = [];
  private routes: Route[] = [];
  private fallbackHandler: RouteHandler | null = null;

  /** Answer with `handler(req, params)` — or with a fixed JSON body / `reply()`. */
  on(method: string, pattern: string, handler: RouteHandler): this;
  on(method: string, pattern: string, body: unknown): this;
  on(method: string, pattern: string, handler: unknown): this {
    return this.add(method, pattern, handler, false);
  }

  once(method: string, pattern: string, handler: RouteHandler): this;
  once(method: string, pattern: string, body: unknown): this;
  once(method: string, pattern: string, handler: unknown): this {
    return this.add(method, pattern, handler, true);
  }

  /** Answers requests no route matches (instead of 404). */
  fallback(handler: RouteHandler): this;
  fallback(body: unknown): this;
  fallback(handler: unknown): this {
    this.fallbackHandler = typeof handler === 'function' ? (handler as RouteHandler) : () => handler;
    return this;
  }

  /** Requests to `method path` (path without /api/v1, query ignored). */
  callsTo(method: string, path: string): FakeRequest[] {
    return this.calls.filter((c) => c.method === method && c.path === path);
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
    const request: FakeRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api\/v1/, ''),
      query: Object.fromEntries(url.searchParams),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      headers,
      credentials: init?.credentials,
      keepalive: init?.keepalive,
    };
    this.calls.push(request);
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const match = this.match(request);
    if (!match && this.fallbackHandler) {
      const result = await this.fallbackHandler(request, {});
      return toResponse(isReply(result) ? result : reply(result));
    }
    if (!match) {
      this.unmatched.push(request);
      return toResponse(
        apiError(404, 'not_found', undefined, `No fake route for ${request.method} ${request.path}`),
      );
    }
    const result = await match.route.handler(request, match.params);
    return toResponse(isReply(result) ? result : reply(result));
  };

  private add(method: string, pattern: string, handler: unknown, once: boolean): this {
    const { regex, keys } = compile(pattern);
    const fn: RouteHandler = typeof handler === 'function' ? (handler as RouteHandler) : () => handler;
    const route: Route = { method: method.toUpperCase(), regex, keys, handler: fn, once };
    // Inserting before the first persistent route keeps `once` routes first and in FIFO order, and puts a new
    // persistent route ahead of the older ones (newest wins).
    const firstPersistent = this.routes.findIndex((r) => !r.once);
    this.routes.splice(firstPersistent === -1 ? this.routes.length : firstPersistent, 0, route);
    return this;
  }

  private match(request: FakeRequest): { route: Route; params: Record<string, string> } | null {
    for (const route of this.routes) {
      if (route.method !== request.method) continue;
      const m = route.regex.exec(request.path);
      if (!m) continue;
      if (route.once) this.routes.splice(this.routes.indexOf(route), 1);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)]));
      return { route, params };
    }
    return null;
  }
}

function toResponse(r: FakeReply): Response {
  if (r.status === 204 || r.body === undefined)
    return new Response(null, { status: r.status === 200 ? 204 : r.status });
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { 'content-type': 'application/json' },
  });
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
