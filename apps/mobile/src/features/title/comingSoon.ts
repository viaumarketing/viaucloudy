import { formatComingSoon, formatDate } from '@viaucloudy/app-core';
import type { Episode, PlayTarget, SeasonSummary, TitleDetail } from '@viaucloudy/contracts';

/**
 * Scheduled releases ("coming soon") on the title page. Pure (no React Native), unit tested.
 */

/** What sits where Play / Resume normally is. */
export type PlayState =
  | { kind: 'play'; target: PlayTarget }
  /** Scheduled: a label ("Coming December 12") that cannot be pressed. */
  | { kind: 'coming'; label: string }
  | { kind: 'unavailable' };

export function titlePlayState(
  detail: Pick<TitleDetail, 'playTarget' | 'comingSoon'>,
  now: number = Date.now(),
): PlayState {
  const coming = detail.comingSoon ?? null;
  const target = detail.playTarget;
  const label = coming ? formatComingSoon(coming, { now }) : '';
  // The whole title is scheduled (nothing to play before its date), or nothing is playable yet at all.
  if (coming && ((coming.seasonNumber === null && label) || !target)) {
    return { kind: 'coming', label: label || 'Coming soon' };
  }
  return target ? { kind: 'play', target } : { kind: 'unavailable' };
}

/**
 * The small header line of a playable show announcing its next season ("Season 2 · Coming December 12"); empty
 * otherwise (a scheduled title shows its date in place of Play instead).
 */
export function newSeasonLabel(
  detail: Pick<TitleDetail, 'playTarget' | 'comingSoon'>,
  now: number = Date.now(),
): string {
  const coming = detail.comingSoon;
  if (!coming || coming.seasonNumber === null || !detail.playTarget) return '';
  return formatComingSoon(coming, { now });
}

/** "Coming December 12" next to a scheduled season's name; empty for a released one. */
export function seasonComingLabel(
  season: Pick<SeasonSummary, 'availableFrom'>,
  now: number = Date.now(),
): string {
  return formatComingSoon(season.availableFrom ?? null, { now });
}

export interface EpisodeStatus {
  playable: boolean;
  /** Scheduled with its season / show: not playable before its date. */
  comingSoon: boolean;
  /** Caption under the name: runtime, "Coming December 12", "Arrives Mar 4" or "Not available yet". */
  label: string;
}

export function episodeStatus(
  episode: Pick<Episode, 'available' | 'availableFrom' | 'airDate'>,
  runtime: string,
  now: number = Date.now(),
): EpisodeStatus {
  if (episode.available) return { playable: true, comingSoon: false, label: runtime };
  if (episode.availableFrom) {
    return {
      playable: false,
      comingSoon: true,
      label: formatComingSoon(episode.availableFrom, { now }) || 'Coming soon',
    };
  }
  const label =
    episode.airDate && new Date(episode.airDate).getTime() > now
      ? `Arrives ${formatDate(episode.airDate, { format: { month: 'short', day: 'numeric' } })}`
      : 'Not available yet';
  return { playable: false, comingSoon: false, label };
}

/**
 * A card whose whole title is scheduled ("Coming December 12"): nothing to play from it before then. Empty for a
 * released title (also when only its next season is announced).
 */
export function scheduledCardLabel(
  card: { comingSoon?: { availableFrom: string; seasonNumber: number | null } | null },
  now: number = Date.now(),
): string {
  const coming = card.comingSoon;
  return coming && coming.seasonNumber === null ? formatComingSoon(coming, { now }) : '';
}
