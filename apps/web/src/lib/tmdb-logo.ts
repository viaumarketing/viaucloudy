/**
 * Where the official TMDB logo lives (see components/marketing/ATTRIBUTION.md). The web app serves it through its
 * own endpoint, `TMDB_LOGO_ENDPOINT`, which reads the operator's `TMDB_LOGO_URL` at request time: a NAS owner can
 * add the logo to the published Docker image without rebuilding it. `NEXT_PUBLIC_TMDB_LOGO_URL` (baked in at build
 * time) is the fallback.
 */

/** The web app's logo endpoint (app/attribution/tmdb-logo/route.ts): redirects to the logo, 404 without one. */
export const TMDB_LOGO_ENDPOINT = '/attribution/tmdb-logo';

const LOCAL = 'http://site.invalid';

/**
 * A usable logo address, or null: an absolute `https://` / `http://` URL, or a path on this site
 * (`/attribution/tmdb.svg`, a file in `apps/web/public` at build time). Anything else (other schemes,
 * protocol-relative `//host`, control characters) is ignored rather than sent as a redirect.
 */
export function tmdbLogoTarget(raw: string | null | undefined): string | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  // eslint-disable-next-line no-control-regex -- header injection guard
  if (!value || value.length > 2048 || /[\u0000-\u001f\u007f\\]/.test(value)) return null;
  try {
    if (value.startsWith('/')) {
      if (value.startsWith('//')) return null;
      const url = new URL(value, LOCAL);
      return url.origin === LOCAL ? `${url.pathname}${url.search}` : null;
    }
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The logo to redirect to: the runtime setting first, then the build-time one. */
export function resolveTmdbLogo(env: { TMDB_LOGO_URL?: string; NEXT_PUBLIC_TMDB_LOGO_URL?: string }): string | null {
  return tmdbLogoTarget(env.TMDB_LOGO_URL) ?? tmdbLogoTarget(env.NEXT_PUBLIC_TMDB_LOGO_URL);
}
