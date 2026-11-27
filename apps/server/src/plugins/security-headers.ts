import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';

/**
 * Baseline security headers on every API response, each only when the route did not set its own:
 *  - `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` everywhere (also images, playlists,
 *    segments, subtitles and direct-play files: neither affects how players or <img> load them);
 *  - JSON responses additionally may not be framed or run anything (`X-Frame-Options: DENY`,
 *    `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`). Other content (the avatar SVGs
 *    with their own CSP, the interactive docs page, media) keeps whatever policy its route chose.
 * Caddy adds its site-wide headers only where these are missing, so the stricter API values win.
 */
export const BASELINE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const;

export const JSON_HEADERS = {
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
} as const;

const isJson = (contentType: unknown): boolean =>
  typeof contentType === 'string' && /^application\/([\w.+-]+\+)?json\b/i.test(contentType.trim());

export default fp(
  async function securityHeaders(app: FastifyInstance) {
    app.addHook('onSend', async (_request, reply, payload) => {
      for (const [name, value] of Object.entries(BASELINE_HEADERS)) {
        if (!reply.hasHeader(name)) reply.header(name, value);
      }
      if (isJson(reply.getHeader('content-type'))) {
        for (const [name, value] of Object.entries(JSON_HEADERS)) {
          if (!reply.hasHeader(name)) reply.header(name, value);
        }
      }
      return payload;
    });
  },
  { name: 'security-headers' },
);
