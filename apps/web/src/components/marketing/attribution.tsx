'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { endpointHasTmdbLogo, TMDB_LOGO_ENDPOINT, tmdbLogoTarget } from '@/lib/tmdb-logo';

/**
 * Metadata providers' attribution (required by TMDB and TheTVDB, shown in the footer and on /about).
 *
 * The official TMDB logo is not bundled (it can't be fetched while building offline, and it must be used exactly
 * as TMDB publishes it). Until it is configured, `TmdbLogo` renders a clearly labelled slot of the right size. The
 * operator points the web app at the official file with `TMDB_LOGO_URL` (runtime, no rebuild) or
 * `NEXT_PUBLIC_TMDB_LOGO_URL` (build time): see `ATTRIBUTION.md` next to this file.
 */

/** The exact notice TMDB requires next to its logo. */
export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
/** TheTVDB's attribution wording. */
export const TVDB_NOTICE =
  'TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by TheTVDB.com or its affiliates.';

export const TMDB_URL = 'https://www.themoviedb.org/';
export const TVDB_URL = 'https://thetvdb.com/';

/** Build-time logo (`NEXT_PUBLIC_TMDB_LOGO_URL`): with it the logo shows right away, without asking first. */
export const TMDB_LOGO_SRC: string | null = tmdbLogoTarget(process.env.NEXT_PUBLIC_TMDB_LOGO_URL);

let logoProbe: Promise<boolean> | null = null;

/** Whether the image behind `src` loads (a configured address that is broken keeps the placeholder). */
function imageLoads(src: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const image = new Image();
    image.onload = () => resolve(true);
    image.onerror = () => resolve(false);
    image.src = src;
  });
}

/**
 * Whether the logo endpoint has a logo: asked once per page load and shared by every attribution on the page; the
 * browser keeps the answer for a few minutes. The endpoint answers 204 No Content while `TMDB_LOGO_URL` is unset,
 * which means "no logo" (and no image is requested); a redirect means there is one, and the image must load too.
 */
export function probeTmdbLogo(): Promise<boolean> {
  logoProbe ??= fetch(TMDB_LOGO_ENDPOINT, { redirect: 'manual' })
    .then((response) => (endpointHasTmdbLogo(response) ? imageLoads(TMDB_LOGO_ENDPOINT) : false))
    .catch(() => false);
  return logoProbe;
}

/** Forgets the probe (tests). */
export function resetTmdbLogoProbe() {
  logoProbe = null;
}

/** The logo's address, or null for the placeholder (the server render and first paint always agree). */
function useTmdbLogoSrc(): string | null {
  const [available, setAvailable] = useState(TMDB_LOGO_SRC !== null);
  useEffect(() => {
    if (available) return;
    let alive = true;
    void probeTmdbLogo().then((ok) => {
      if (alive && ok) setAvailable(true);
    });
    return () => {
      alive = false;
    };
  }, [available]);
  // Always the endpoint: it prefers the runtime setting over the build-time one.
  return available ? TMDB_LOGO_ENDPOINT : null;
}

/**
 * TMDB's logo (less prominent than the service's own brand, as TMDB asks), or — until the official file is
 * configured — a neutral slot labelled "TMDB logo".
 */
export function TmdbLogo({ size = 'sm', className }: { size?: 'sm' | 'md'; className?: string }) {
  const height = size === 'md' ? 'h-6' : 'h-4';
  const src = useTmdbLogoSrc();
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a fixed-size SVG/PNG brand asset, no optimisation wanted
      <img src={src} alt="TMDB" className={cn(height, 'w-auto shrink-0', className)} />
    );
  }
  return (
    <span
      role="img"
      aria-label="TMDB logo"
      data-slot="tmdb-logo"
      title="TMDB logo"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded border border-dashed border-border-strong px-2 font-sans font-bold tracking-wide text-muted',
        size === 'md' ? 'h-8 text-xs' : 'h-6 text-[0.625rem]',
        className,
      )}
    >
      TMDB
    </span>
  );
}

const linkClass =
  'font-medium text-muted underline decoration-white/20 underline-offset-2 hover:text-fg hover:decoration-white/60';

/** The providers' notices with the TMDB logo next to its notice. */
export function MetadataAttribution({ size = 'sm', className }: { size?: 'sm' | 'md'; className?: string }) {
  return (
    <div className={cn('grid gap-3', className)}>
      <p className="flex items-start gap-3">
        <a href={TMDB_URL} target="_blank" rel="noopener noreferrer" className="focus-ring mt-0.5 shrink-0 rounded">
          <TmdbLogo size={size} />
          <span className="sr-only"> (opens themoviedb.org in a new tab)</span>
        </a>
        <span>
          Movie and TV metadata and artwork are provided by{' '}
          <a href={TMDB_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
            TMDB
          </a>
          . {TMDB_NOTICE}
        </span>
      </p>
      <p>
        Additional TV metadata comes from{' '}
        <a href={TVDB_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
          TheTVDB
        </a>
        . {TVDB_NOTICE}
      </p>
    </div>
  );
}
