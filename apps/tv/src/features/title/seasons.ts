import type { Episode, TitleDetail } from '@viaucloudy/contracts';

/** Season of a play target label ("Resume S2:E3" → 2), else null. Pure, unit tested. */
export function seasonFromLabel(label: string | null | undefined): number | null {
  const match = /\bS(\d+):E\d+\b/.exec(label ?? '');
  return match?.[1] ? Number(match[1]) : null;
}

/**
 * The season the title page opens on: the one Play continues (the play target names it, "Resume S2:E3"),
 * else the first regular season (specials, season 0, come last), else the first season there is.
 */
export function initialSeasonNumber(title: Pick<TitleDetail, 'seasons' | 'playTarget'>): number {
  const fromTarget = seasonFromLabel(title.playTarget?.label);
  if (fromTarget !== null && title.seasons.some((season) => season.seasonNumber === fromTarget)) return fromTarget;
  return (title.seasons.find((season) => season.seasonNumber > 0) ?? title.seasons[0])?.seasonNumber ?? 1;
}

/**
 * The episode card "Episodes" moves focus to: the play target's episode when playable, else the first playable
 * one, else the first episode (a season that is not released yet still lists its episodes, focusable but not
 * playable, so focus never goes nowhere). Pure, unit tested.
 */
export function episodeFocusTargetId(
  episodes: ReadonlyArray<Pick<Episode, 'id' | 'available'>>,
  targetEpisodeId: string | null | undefined,
): string | null {
  return (
    episodes.find((episode) => episode.id === targetEpisodeId && episode.available)?.id ??
    episodes.find((episode) => episode.available)?.id ??
    episodes[0]?.id ??
    null
  );
}
