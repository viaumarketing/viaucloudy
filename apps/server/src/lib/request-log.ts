import { LogController, type FastifyRequest } from 'fastify';

/**
 * What the server logs about requests: URLs with credentials masked, and no lines for health probes.
 *
 * Media URLs carry a stream token in `?token=` (native players cannot add headers), so every logged URL is
 * passed through `redactUrl`. Docker's HEALTHCHECK calls GET /health every 30 seconds; those requests are not
 * logged (the route still logs its own warning when the database is unreachable).
 */

/** Query parameters whose values are credentials (compared case-insensitively). */
const SECRET_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'id_token',
  'stream_token',
  'streamtoken',
  'api_key',
  'apikey',
  'key',
  'password',
  'secret',
  'client_secret',
  'signature',
  'sig',
  'code',
]);

export const REDACTED = 'REDACTED';

/** `url` (path + query) with the values of credential-bearing query parameters replaced by `REDACTED`. */
export function redactUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const hash = url.indexOf('#', q);
  const query = url.slice(q + 1, hash < 0 ? undefined : hash);
  const parts = query.split('&').map((part) => {
    const eq = part.indexOf('=');
    const rawName = eq < 0 ? part : part.slice(0, eq);
    let name = rawName;
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '));
    } catch {
      // Malformed escapes: compare the raw name.
    }
    return eq >= 0 && SECRET_QUERY_PARAMS.has(name.trim().toLowerCase()) ? `${rawName}=${REDACTED}` : part;
  });
  return `${url.slice(0, q)}?${parts.join('&')}${hash < 0 ? '' : url.slice(hash)}`;
}

const firstHeader = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Fastify's default request serializer, with the URL redacted. */
export function serializeRequest(request: FastifyRequest) {
  return {
    method: request.method,
    url: redactUrl(request.url),
    version: firstHeader(request.headers?.['accept-version']),
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

/** True for the health probe (`GET` / `HEAD` of `<apiPrefix>/health`, with or without a query or trailing slash). */
export function isHealthProbe(request: Pick<FastifyRequest, 'method' | 'url'>, apiPrefix: string): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const path = request.url.split('?', 1)[0]!.replace(/\/+$/, '');
  return path === `${apiPrefix}/health`;
}

/**
 * Fastify's request-lifecycle logger, quiet for health probes. Its "route not found" line logs the raw URL, so
 * it is redacted here as well.
 */
export class AppLogController extends LogController {
  constructor(private readonly apiPrefix: string) {
    super();
  }

  override isLogDisabled(request: FastifyRequest): boolean {
    return isHealthProbe(request, this.apiPrefix) || super.isLogDisabled(request);
  }

  override routeNotFound(request: FastifyRequest): void {
    if (this.isLogDisabled(request)) return;
    request.log.info(`Route ${request.raw.method}:${redactUrl(request.raw.url ?? '')} not found`);
  }
}
