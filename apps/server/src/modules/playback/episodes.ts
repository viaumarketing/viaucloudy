import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { NextEpisode } from '@viaucloudy/contracts';
import type { DbOrTx } from '../../db/client';
import { episodes, mediaFiles, seasons, watchProgress } from '../../db/schema';
import { episodeLabel } from './tracks';

export type EpisodeRow = typeof episodes.$inferSelect;

/**
 * Episodes of a show that have a file playback would pick (present and probed without error — the same rule as
 * the service's file selection), in watch order (regular seasons first, specials last). So "next up" / autoplay
 * skip an episode whose only file is broken instead of offering one that answers 404.
 */
export async function playableEpisodes(db: DbOrTx, titleId: string): Promise<EpisodeRow[]> {
  return db
    .select()
    .from(episodes)
    .where(
      and(
        eq(episodes.titleId, titleId),
        sql`exists (select 1 from ${mediaFiles} where ${mediaFiles.episodeId} = ${episodes.id} and ${mediaFiles.isMissing} = false and ${mediaFiles.probeError} is null)`,
        // Seasons scheduled for later ("coming soon") are not playable yet: autoplay and "next up" skip them.
        sql`not exists (select 1 from ${seasons} where ${seasons.id} = ${episodes.seasonId} and (${seasons.availableFrom} > now() or ${seasons.isHidden}))`,
      ),
    )
    .orderBy(sql`(${episodes.seasonNumber} = 0)`, asc(episodes.seasonNumber), asc(episodes.episodeNumber));
}

/**
 * The episode after `current` in a playable list: the next regular episode (skipping specials), or — when the
 * current one is a special — the next special.
 */
export function episodeAfter(list: readonly EpisodeRow[], current: { seasonNumber: number; episodeNumber: number }): EpisodeRow | null {
  const after = (e: EpisodeRow) =>
    e.seasonNumber > current.seasonNumber || (e.seasonNumber === current.seasonNumber && e.episodeNumber > current.episodeNumber);
  if (current.seasonNumber === 0) return list.find((e) => e.seasonNumber === 0 && after(e)) ?? null;
  return list.find((e) => e.seasonNumber > 0 && after(e)) ?? null;
}

/**
 * "Next up" for a profile: the last touched episode when unfinished, else the one after it; never-watched shows
 * (and fully watched ones) start at the first regular episode.
 */
export async function nextUpEpisode(db: DbOrTx, profileId: string, titleId: string): Promise<EpisodeRow | null> {
  const [list, [last]] = await Promise.all([
    playableEpisodes(db, titleId),
    db
      .select({
        episodeId: watchProgress.episodeId,
        completed: watchProgress.completed,
        seasonNumber: episodes.seasonNumber,
        episodeNumber: episodes.episodeNumber,
      })
      .from(watchProgress)
      .innerJoin(episodes, eq(episodes.id, watchProgress.episodeId))
      .where(and(eq(watchProgress.profileId, profileId), eq(watchProgress.titleId, titleId), isNotNull(watchProgress.episodeId)))
      .orderBy(desc(watchProgress.updatedAt))
      .limit(1),
  ]);
  if (list.length === 0) return null;
  const first = list.find((e) => e.seasonNumber > 0) ?? list[0]!;
  if (!last) return first;
  const current = list.find((e) => e.id === last.episodeId);
  if (current && !last.completed) return current;
  return episodeAfter(list, last) ?? first;
}

export function toNextEpisode(e: EpisodeRow): NextEpisode {
  return {
    titleId: e.titleId,
    episodeId: e.id,
    seasonNumber: e.seasonNumber,
    episodeNumber: e.episodeNumber,
    name: e.name,
    still: e.stillKey,
    runtimeMinutes: e.runtimeMinutes,
    label: episodeLabel(e.seasonNumber, e.episodeNumber),
  };
}

/** Next playable episode after `episodeId` (null for the last one). */
export async function nextEpisodeAfter(db: DbOrTx, titleId: string, episode: { seasonNumber: number; episodeNumber: number }): Promise<NextEpisode | null> {
  const next = episodeAfter(await playableEpisodes(db, titleId), episode);
  return next ? toNextEpisode(next) : null;
}
