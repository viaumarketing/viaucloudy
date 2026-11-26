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
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    '@viaucloudy/api-client',
    '@viaucloudy/contracts',
    '@viaucloudy/design-tokens',
    '@viaucloudy/app-core',
  ],
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_APP_VERSION: appVersion() },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` }];
  },
};

export default nextConfig;
