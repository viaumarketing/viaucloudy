import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { PlayTarget } from '@viaucloudy/contracts';
import { episodes, mediaFiles, watchProgress } from '../../db/schema';
import { mediaFilePlayable } from '../../services/visibility';
import { episodeAvailable, episodeCode, episodeIsAfter, episodeOrder, type CatalogContext } from './context';

export interface EpisodeRef {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  /** Best known duration: longest playable file, else metadata runtime, else 0. */
  durationMs: number;
}

/** Duration of an episode's longest playable file (null when unknown). */
const episodeFileDuration = sql<number | null>`(select max(${mediaFiles.durationMs}) from ${mediaFiles}
  where ${mediaFiles.episodeId} = ${episodes.id} and ${mediaFilePlayable()})`;

/**
 * For each (title, season, episode) the next *available* episode in viewing order, in one query
 * (VALUES list joined to episodes, DISTINCT ON the title). Titles without a next episode are absent.
 */
export async function nextEpisodes(
  ctx: CatalogContext,
  from: Array<{ titleId: string; seasonNumber: number; episodeNumber: number }>,
): Promise<Map<string, EpisodeRef>> {
  const out = new Map<string, EpisodeRef>();
  if (!from.length) return out;
  const values = sql.join(
    from.map((f) => sql`(${f.titleId}::uuid, ${f.seasonNumber}::int, ${f.episodeNumber}::int)`),
    sql`, `,
  );
  const result = await ctx.db.execute<{
    title_id: string;
    id: string;
    season_number: number;
    episode_number: number;
    name: string;
    runtime_minutes: number | null;
    file_duration_ms: number | null;
  }>(sql`
    select distinct on (c.title_id) c.title_id, ${episodes.id} as id, ${episodes.seasonNumber} as season_number,
      ${episodes.episodeNumber} as episode_number, ${episodes.name} as name, ${episodes.runtimeMinutes} as runtime_minutes,
      ${episodeFileDuration} as file_duration_ms
    from (values ${values}) as c(title_id, s, n)
    join ${episodes} on ${episodes.titleId} = c.title_id and ${episodeIsAfter(episodes, sql`c.s`, sql`c.n`)}
    where ${episodeAvailable()}
    order by c.title_id, ${sql.join(episodeOrder(), sql`, `)}
  `);
  for (const r of result.rows) {
    out.set(r.title_id, {
      id: r.id,
      seasonNumber: r.season_number,
      episodeNumber: r.episode_number,
      name: r.name,
      durationMs: r.file_duration_ms ?? (r.runtime_minutes ? r.runtime_minutes * 60_000 : 0),
    });
  }
  return out;
}

/** First available episode of a show in viewing order (S1:E1 normally; specials only when nothing else). */
async function firstEpisode(ctx: CatalogContext, titleId: string): Promise<{ id: string; seasonNumber: number; episodeNumber: number } | null> {
  const [row] = await ctx.db
    .select({ id: episodes.id, seasonNumber: episodes.seasonNumber, episodeNumber: episodes.episodeNumber })
    .from(episodes)
    .where(and(eq(episodes.titleId, titleId), episodeAvailable()))
    .orderBy(...episodeOrder())
    .limit(1);
  return row ?? null;
}

/**
 * What "Play" does for this profile.
 *  - Movies: `Resume` at the saved position, else `Play` from the start (also after finishing it).
 *  - Shows: `Resume S2:E3` for an in-progress episode, else `Play S2:E4` (next after the last completed),
 *    else `Play S1:E1` (never started, or finished → start over).
 * Returns null only when nothing is playable.
 */
export async function playTargetFor(
  ctx: CatalogContext,
  title: { id: string; type: 'movie' | 'show'; availableFrom?: Date | null },
): Promise<PlayTarget | null> {
  const profileId = ctx.viewer.profileId;
  // "Coming soon": nothing to play before the release date (episodes of a scheduled show are unavailable too).
  if (title.availableFrom && title.availableFrom.getTime() > ctx.now.getTime()) return null;
  if (title.type === 'movie') {
    const [p] = await ctx.db
      .select({ positionMs: watchProgress.positionMs, completed: watchProgress.completed })
      .from(watchProgress)
      .where(and(eq(watchProgress.profileId, profileId), eq(watchProgress.titleId, title.id), isNull(watchProgress.episodeId)))
      .limit(1);
    if (p && !p.completed && p.positionMs > 0) return { titleId: title.id, episodeId: null, positionMs: p.positionMs, label: 'Resume' };
    return { titleId: title.id, episodeId: null, positionMs: 0, label: 'Play' };
  }

  const [latest] = await ctx.db
    .select({
      episodeId: episodes.id,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      positionMs: watchProgress.positionMs,
      completed: watchProgress.completed,
      available: sql<boolean>`${episodeAvailable()}`,
    })
    .from(watchProgress)
    .innerJoin(episodes, eq(episodes.id, watchProgress.episodeId))
    .where(and(eq(watchProgress.profileId, profileId), eq(watchProgress.titleId, title.id)))
    .orderBy(desc(watchProgress.updatedAt))
    .limit(1);

  if (latest) {
    if (!latest.completed && latest.available) {
      const code = episodeCode(latest.seasonNumber, latest.episodeNumber);
      return latest.positionMs > 0
        ? { titleId: title.id, episodeId: latest.episodeId, positionMs: latest.positionMs, label: `Resume ${code}` }
        : { titleId: title.id, episodeId: latest.episodeId, positionMs: 0, label: `Play ${code}` };
    }
    const next = (await nextEpisodes(ctx, [{ titleId: title.id, ...latest }])).get(title.id);
    if (next) {
      return { titleId: title.id, episodeId: next.id, positionMs: 0, label: `Play ${episodeCode(next.seasonNumber, next.episodeNumber)}` };
    }
    // An unfinished episode that is no longer available and nothing after it: fall through to the start.
  }

  const first = await firstEpisode(ctx, title.id);
  if (!first) return null;
  return { titleId: title.id, episodeId: first.id, positionMs: 0, label: `Play ${episodeCode(first.seasonNumber, first.episodeNumber)}` };
}
