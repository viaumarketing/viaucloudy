import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * In production Caddy routes /api/* straight to the media server, so these rewrites only matter when the web
 * app is reached directly (dev, or a deployment without the proxy). API_INTERNAL_URL = server origin.
 */
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

function appVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const nextConfig: NextConfig = {
  output: 'standalone',
  // Several local dev stacks can run `next dev` side by side, each with its own build dir (scripts/dev-stack.sh).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    '@vyntrix/api-client',
    '@vyntrix/contracts',
    '@vyntrix/design-tokens',
    '@vyntrix/app-core',
  ],
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_APP_VERSION: appVersion() },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` }];
  },
  /** Pages of the old storefront (servers no longer sell plans): old bookmarks and emails land somewhere useful. */
  async redirects() {
    return [
      { source: '/plans', destination: '/', permanent: false },
      { source: '/account/billing', destination: '/account', permanent: false },
      { source: '/checkout/:path*', destination: '/account', permanent: false },
    ];
  },
  /**
   * The same baseline as deploy/caddy (which only adds them when missing), for deployments that reach the web
   * app without the proxy: no framing by other sites (sign-in and PIN pages), no MIME sniffing, no full URLs
   * (reset tokens) in cross-origin referrers.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
