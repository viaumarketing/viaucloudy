#!/usr/bin/env node
/**
 * Production web server for one dev stack (WEB_MODE=prod): serves the existing `next build` of apps/web and
 * proxies /api/* to this stack's media server at runtime.
 *
 * Why not `next start`: rewrites (next.config.ts → API_INTERNAL_URL) are baked into the build, so every stack
 * sharing one build would talk to the same API. Intercepting /api here lets any number of stacks share a build.
 *
 * Env: WEB_DIR (apps/web), PORT, HOSTNAME (default 0.0.0.0), API_INTERNAL_URL (server origin).
 */
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const webDir = path.resolve(process.env.WEB_DIR ?? 'apps/web');
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOSTNAME ?? '0.0.0.0';
const api = new URL(process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000');

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer']);

function proxy(req, res) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
  // This server is the edge for the web app: the client address is the socket's, never a client-sent header
  // (the media server trusts X-Forwarded-For, e.g. for its per-IP login rate limits).
  headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
  headers['x-forwarded-proto'] = 'http';
  headers['x-forwarded-host'] = req.headers.host ?? '';
  const upstream = http.request(
    { protocol: api.protocol, hostname: api.hostname, port: api.port, method: req.method, path: req.url, headers },
    (up) => {
      const out = {};
      for (const [k, v] of Object.entries(up.headers)) if (!HOP_BY_HOP.has(k)) out[k] = v;
      res.writeHead(up.statusCode ?? 502, out);
      up.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (res.headersSent) return res.destroy(err);
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'bad_gateway', message: `API unreachable at ${api.origin}` } }));
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

const require = createRequire(path.join(webDir, 'package.json'));
const next = require('next');
const app = next({ dev: false, dir: webDir, hostname: 'localhost', port });
const handle = app.getRequestHandler();
await app.prepare();

const server = http.createServer((req, res) => {
  if (req.url === '/api' || req.url?.startsWith('/api/')) return proxy(req, res);
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
server.listen(port, hostname, () => console.log(`> web (production build) on http://localhost:${port}, /api → ${api.origin}`));

// Stop accepting connections, end idle keep-alive ones now and give in-flight requests a few seconds.
const shutdown = () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => {
    server.closeAllConnections();
    process.exit(0);
  }, 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
