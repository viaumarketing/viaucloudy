import { cn } from '@/lib/cn';

/**
 * Metadata providers' attribution (required by TMDB and TheTVDB, shown in the footer and on /about).
 *
 * The official TMDB logo is not bundled (it can't be fetched while building offline, and it must be used exactly
 * as TMDB publishes it). Until it is, `TmdbLogo` renders a clearly labelled slot of the right size. To drop in the
 * official asset see `ATTRIBUTION.md` next to this file: put the file under `apps/web/public/attribution/` and set
 * `NEXT_PUBLIC_TMDB_LOGO_URL` (or the default below) to its path.
 */

/** The exact notice TMDB requires next to its logo. */
export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
/** TheTVDB's attribution wording. */
export const TVDB_NOTICE =
  'TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by TheTVDB.com or its affiliates.';

export const TMDB_URL = 'https://www.themoviedb.org/';
export const TVDB_URL = 'https://thetvdb.com/';

/** Path or URL of the official TMDB logo once it has been added; null renders the labelled slot. */
export const TMDB_LOGO_SRC: string | null = process.env.NEXT_PUBLIC_TMDB_LOGO_URL?.trim() || null;

/**
 * TMDB's logo (less prominent than the service's own brand, as TMDB asks), or — until the official file is added —
 * a neutral slot labelled "TMDB logo".
 */
export function TmdbLogo({ size = 'sm', className }: { size?: 'sm' | 'md'; className?: string }) {
  const height = size === 'md' ? 'h-6' : 'h-4';
  if (TMDB_LOGO_SRC) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a fixed-size SVG/PNG brand asset, no optimisation wanted
      <img src={TMDB_LOGO_SRC} alt="TMDB" className={cn(height, 'w-auto shrink-0', className)} />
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
