type Handler = (request: { body: unknown; url: URL; authorization: string | undefined }) => unknown | Promise<unknown>;

/** Thrown from a handler to answer with an API error body. */
export class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
  static error(status: number, code: string, message = code) {
    return new Reply(status, { error: { code, message } });
  }
}

/**
 * Route table standing in for the media server: `api.on('POST', '/auth/login', handler)`. Unknown routes answer
 * 404 so a test fails loudly when the UI calls something unexpected; `calls` records every request.
 */
export class FakeApi {
  readonly calls: Array<{ method: string; path: string; body: unknown; authorization?: string }> = [];
  private readonly routes = new Map<string, Handler>();

  on(method: string, path: string, handler: Handler): this {
    this.routes.set(`${method} ${path}`, handler);
    return this;
  }

  has(method: string, path: string): boolean {
    return this.routes.has(`${method} ${path}`);
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const authorization = new Headers(init?.headers).get('authorization') ?? undefined;
    this.calls.push({ method, path, body, ...(authorization ? { authorization } : {}) });
    const handler = this.routes.get(`${method} ${path}`);
    if (!handler)
      return json(404, { error: { code: 'not_found', message: `No fake route for ${method} ${path}` } });
    try {
      return json(200, await handler({ body, url, authorization }));
    } catch (err) {
      if (err instanceof Reply) return json(err.status, err.body);
      throw err;
    }
  };
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
