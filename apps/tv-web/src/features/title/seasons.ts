import type { TitleDetail } from '@viaucloudy/contracts';

/** Season of a play target label ("Resume S2:E3" → 2), else null. Pure, unit tested. */
export function seasonFromLabel(label: string | null | undefined): number | null {
  const match = /\bS(\d+):E\d+\b/.exec(label ?? '');
  return match?.[1] ? Number(match[1]) : null;
}

/**
 * The season the title page opens on: the one Play continues (the play target names it, "Resume S2:E3"),
 * else the first regular season (specials, season 0, come last), else the first season there is. Copied from apps/tv.
 */
export function initialSeasonNumber(title: Pick<TitleDetail, 'seasons' | 'playTarget'>): number {
  const fromTarget = seasonFromLabel(title.playTarget?.label);
  if (fromTarget !== null && title.seasons.some((season) => season.seasonNumber === fromTarget)) return fromTarget;
  return (title.seasons.find((season) => season.seasonNumber > 0) ?? title.seasons[0])?.seasonNumber ?? 1;
}
