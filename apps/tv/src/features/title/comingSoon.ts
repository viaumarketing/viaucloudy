import { formatComingSoon } from '@viaucloudy/app-core';
import type { Episode, PlayTarget, SeasonSummary, TitleDetail } from '@viaucloudy/contracts';

/** Scheduled releases ("coming soon") on the title page. Pure (no React Native), unit tested. */

/** What sits where Play / Resume normally is. */
export type PlayState =
  | { kind: 'play'; target: PlayTarget }
  /** Scheduled: a label ("Coming December 12") that is not focusable (focus starts on the next action). */
  | { kind: 'coming'; label: string }
  | { kind: 'unavailable' };

export function titlePlayState(detail: Pick<TitleDetail, 'playTarget' | 'comingSoon'>, now: number = Date.now()): PlayState {
  const coming = detail.comingSoon ?? null;
  const target = detail.playTarget;
  const label = coming ? formatComingSoon(coming, { now }) : '';
  // The whole title is scheduled (nothing to play before its date), or nothing is playable yet at all.
  if (coming && ((coming.seasonNumber === null && label) || !target)) return { kind: 'coming', label: label || 'Coming soon' };
  return target ? { kind: 'play', target } : { kind: 'unavailable' };
}

/**
 * The header line of a playable show announcing its next season ("Season 2 · Coming December 12"); empty
 * otherwise (a scheduled title shows its date in place of Play instead).
 */
export function newSeasonLabel(detail: Pick<TitleDetail, 'playTarget' | 'comingSoon'>, now: number = Date.now()): string {
  const coming = detail.comingSoon;
  if (!coming || coming.seasonNumber === null || !detail.playTarget) return '';
  return formatComingSoon(coming, { now });
}

/** "Coming December 12" next to a scheduled season's name; empty for a released one. */
export function seasonComingLabel(season: Pick<SeasonSummary, 'availableFrom'>, now: number = Date.now()): string {
  return formatComingSoon(season.availableFrom ?? null, { now });
}

/** "Coming December 12" for an episode not playable before its season's / show's release; null otherwise. */
export function episodeComingLabel(episode: Pick<Episode, 'available' | 'availableFrom'>, now: number = Date.now()): string | null {
  if (episode.available || !episode.availableFrom) return null;
  return formatComingSoon(episode.availableFrom, { now }) || 'Coming soon';
}
