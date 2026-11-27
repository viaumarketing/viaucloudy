import { brand } from '@viaucloudy/design-tokens';
import { cache } from 'react';

/**
 * Server-side twin of `useBrandName()` (src/lib/brand.ts) for metadata (page titles, Open Graph, the web app
 * manifest). Reads `GET /system/info → name` from the media server at request time, so a NAS owner's server name
 * replaces the build-time brand of a published Docker image. Never import this from a client component.
 */

/** Same fallback as the client: `NEXT_PUBLIC_BRAND_NAME` (build time), else the ViauCloudy brand. */
export const SERVER_FALLBACK_BRAND_NAME: string = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || brand.name;

/** Server name changes are rare: pages pick up a new name within five minutes (ISR / data cache). */
export const BRAND_REVALIDATE_SECONDS = 300;

/** A slow or unreachable server (e.g. during `next build`) must not hold up rendering. */
const TIMEOUT_MS = 1500;

/** API_INTERNAL_URL is read at runtime here (unlike the /api rewrite, which is fixed at build time). */
const apiOrigin = () => (process.env.API_INTERNAL_URL || 'http://localhost:4000').replace(/\/+$/, '');

export const getServerBrandName = cache(async (): Promise<string> => {
  try {
    const response = await fetch(`${apiOrigin()}/api/v1/system/info`, {
      headers: { accept: 'application/json' },
      next: { revalidate: BRAND_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return SERVER_FALLBACK_BRAND_NAME;
    const body = (await response.json()) as { name?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    return name || SERVER_FALLBACK_BRAND_NAME;
  } catch {
    return SERVER_FALLBACK_BRAND_NAME;
  }
});
