import { ApiClient, ApiError, createApiClient } from '@viaucloudy/api-client';
import type { App } from '../../src/app';

type InjectMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
const INJECT_METHODS = new Set<string>(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** A `fetch` that hands requests straight to `app.inject` (no network, same validation and services). */
export function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input));
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (!INJECT_METHODS.has(method)) throw new TypeError(`injectFetch: unsupported method ${method}`);
    const body = init?.body ?? null;
    if (body !== null && typeof body !== 'string') throw new TypeError('injectFetch: only string bodies are supported');
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? request?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const res = await app.inject({ method: method as InjectMethod, url: url.pathname + url.search, headers, payload: body ?? undefined });
    const out = new Headers();
    for (const [key, value] of Object.entries(res.headers)) {
      if (value === undefined) continue;
      for (const v of Array.isArray(value) ? value : [value]) out.append(key, String(v));
    }
    const empty = res.statusCode === 204 || res.statusCode === 304 || method === 'HEAD';
    return new Response(empty ? null : res.rawPayload, { status: res.statusCode, headers: out });
  };
}

/** Device name of the seed's own sign-ins (their records are deleted again at the end of a run). */
export const DEMO_SEED_DEVICE_NAME = 'ViauCloudy demo seed';

/** The typed client every ViauCloudy app uses, wired to the in-process app. One client = one device session. */
export function demoClient(app: App, deviceName = DEMO_SEED_DEVICE_NAME): ApiClient {
  return createApiClient({
    baseUrl: 'http://demo-seed.invalid',
    identity: { platform: 'web', deviceName, appVersion: 'seed' },
    fetch: injectFetch(app),
  });
}

export const isApiError = (err: unknown, code?: string): err is ApiError =>
  err instanceof ApiError && (code === undefined || err.code === code);

export type { ApiClient };
