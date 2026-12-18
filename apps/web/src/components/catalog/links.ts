'use client';

import { ApiError } from '@vyntrix/api-client';
import type { Genre, PlayTarget } from '@vyntrix/contracts';
import { usePathname } from 'next/navigation';
import { routes, safeNext, withParams } from '@/lib/routes';

export interface WatchLinkOptions {
  /** Episode to play (shows). Without it the player resumes / starts the right episode itself. */
  episodeId?: string | null;
  /** Start position. Omitted = the player resumes from the profile's progress. */
  positionMs?: number | null;
  /** Start from the beginning (`t=0`). */
  startOver?: boolean;
  /** Page to return to when the player closes. */
  from?: string | null;
}

/** `/watch/{titleId}?episode=…&t=…&from=…` — the player URL shared by every web page. */
export function watchHref(titleId: string, options: WatchLinkOptions = {}): string {
  const seconds = options.startOver
    ? 0
    : options.positionMs && options.positionMs > 0
      ? Math.floor(options.positionMs / 1000)
      : null;
  return withParams(routes.watch(titleId), {
    episode: options.episodeId ?? null,
    t: seconds === null ? null : String(seconds),
    from: safeNext(options.from ?? null),
  });
}

/** Player URL for a title's "Play / Resume" target. */
export const playTargetHref = (target: PlayTarget, from?: string | null): string =>
  watchHref(target.titleId, { episodeId: target.episodeId, positionMs: target.positionMs, from });

/**
 * The current page (path + query) for `from=`: read when the link renders, so it carries the search query or
 * the selected season. The streaming pages only render on the client (behind `<Guard>`).
 */
export function useFromPath(): string {
  const pathname = usePathname();
  // Read at every render (not memoized): `?q=` / `?season=` change without a new pathname.
  return typeof window === 'undefined' ? pathname : `${pathname}${window.location.search}`;
}

/** Genre slug for a genre name from the profile's genre list (cards carry names, browse takes slugs). */
export function genreSlugFor(name: string, genres: readonly Genre[] | undefined): string | null {
  const lower = name.toLowerCase();
  return genres?.find((g) => g.name.toLowerCase() === lower)?.slug ?? null;
}

/**
 * A title / person / genre page whose resource does not exist for this profile: 404 (removed, or not visible to
 * the profile or access level) or 400 (a malformed id in the URL). Shown as "not available", without a retry.
 */
export const isMissingResource = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 404 || error.status === 400);
