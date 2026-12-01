import { formatComingSoon } from '@viaucloudy/app-core';
import type { ComingSoon, Episode, PlayTarget, SeasonSummary } from '@viaucloudy/contracts';

/** What the "coming soon" wording needs of a title (a `TitleDetail`, or the home billboard). */
export interface ScheduledTitle {
  comingSoon?: ComingSoon | null;
  playTarget: PlayTarget | null;
}

/**
 * "Coming December 12", shown where Play would be: the whole title is scheduled (`comingSoon.seasonNumber` null),
 * or nothing of it can be played yet and a release date is set. Null when Play applies (or the date has passed).
 * Pure, unit tested.
 */
export function titleComingLabel(title: ScheduledTitle, now: number = Date.now()): string | null {
  const coming = title.comingSoon;
  if (!coming) return null;
  if (coming.seasonNumber !== null && title.playTarget) return null;
  return formatComingSoon(coming.availableFrom, { now }) || null;
}

/** "Season 2 · Coming December 12": a show that can be played announces its next season. Pure, unit tested. */
export function nextSeasonLabel(title: ScheduledTitle, now: number = Date.now()): string | null {
  const coming = title.comingSoon;
  if (!coming || coming.seasonNumber === null || !title.playTarget) return null;
  return formatComingSoon(coming, { now }) || null;
}

/** "Coming December 12" for a season released later (season tabs). Pure. */
export function seasonComingLabel(season: Pick<SeasonSummary, 'availableFrom'>, now: number = Date.now()): string | null {
  return formatComingSoon(season.availableFrom ?? null, { now }) || null;
}

/** "Coming December 12" for an episode that cannot be played before its season's / show's release date. Pure. */
export function episodeComingLabel(episode: Pick<Episode, 'available' | 'availableFrom'>, now: number = Date.now()): string | null {
  if (episode.available) return null;
  return formatComingSoon(episode.availableFrom ?? null, { now }) || null;
}
