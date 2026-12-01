import { asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { ComingSoon, ImageSet, TitleCard, TitleUserState } from '@viaucloudy/contracts';
import { episodes, genres, libraries, myList, seasons, titleGenres, titleRatings, titles, watchProgress } from '../../db/schema';
import { nextReleaseAt, nextReleaseSeason } from '../../services/visibility';
import {
  BADGE_WINDOW_DAYS,
  daysBefore,
  episodeAvailable,
  episodeIsAfter,
  NEW_EPISODES_MIN_GAP_MS,
  progressDurationMs,
  progressRatio,
  type CatalogContext,
} from './context';

/**
 * Batch hydration of TitleCards. Listing queries only select ordered title ids (plus sort keys); this turns any
 * number of ids into cards with exactly three queries — title columns, genres, per-profile state — so no
 * endpoint ever issues per-title queries.
 */

/** Columns every card needs. `seasonCount` counts regular seasons that have episodes (specials only if alone). */
export const cardColumns = {
  id: titles.id,
  type: titles.type,
  title: titles.title,
  year: titles.year,
  maturityLevel: titles.maturityLevel,
  contentRating: titles.contentRating,
  runtimeMinutes: titles.runtimeMinutes,
  posterKey: titles.posterKey,
  backdropKey: titles.backdropKey,
  thumbKey: titles.thumbKey,
  logoKey: titles.logoKey,
  addedAt: titles.addedAt,
  lastMediaAddedAt: titles.lastMediaAddedAt,
  seasonCount: sql<number | null>`case when ${titles.type} = 'show' then (
      select coalesce(
        nullif(count(distinct ${episodes.seasonNumber}) filter (where ${episodes.seasonNumber} > 0), 0),
        count(distinct ${episodes.seasonNumber})
      )::int from ${episodes} where ${episodes.titleId} = ${titles.id}
        and not exists (select 1 from ${seasons} where ${seasons.id} = ${episodes.seasonId} and ${seasons.isHidden})
    ) end`.as('season_count'),
  comingAt: sql<Date | string | null>`${nextReleaseAt()}`.as('coming_at'),
  comingSeason: sql<number | null>`${nextReleaseSeason()}`.as('coming_season'),
};

export type CardRow = {
  id: string;
  type: 'movie' | 'show';
  title: string;
  year: number | null;
  maturityLevel: number;
  contentRating: string | null;
  runtimeMinutes: number | null;
  posterKey: string | null;
  backdropKey: string | null;
  thumbKey: string | null;
  logoKey: string | null;
  addedAt: Date;
  lastMediaAddedAt: Date | null;
  seasonCount: number | null;
  /** Scheduled release ("coming soon"): see `nextReleaseAt`. */
  comingAt?: Date | string | null;
  comingSeason?: number | null;
};

export const imageSet = (row: Pick<CardRow, 'posterKey' | 'backdropKey' | 'thumbKey' | 'logoKey'>): ImageSet => ({
  poster: row.posterKey,
  backdrop: row.backdropKey,
  thumb: row.thumbKey,
  logo: row.logoKey,
});

/**
 * "New Episodes": a show received media within the badge window, clearly after it was first added.
 * "Recently Added": the title itself was added within the window.
 */
export function badgeFor(row: Pick<CardRow, 'type' | 'addedAt' | 'lastMediaAddedAt'>, now: Date): string | null {
  const windowStart = daysBefore(now, BADGE_WINDOW_DAYS).getTime();
  const last = row.lastMediaAddedAt?.getTime() ?? null;
  if (row.type === 'show' && last !== null && last >= windowStart && row.addedAt.getTime() < last - NEW_EPISODES_MIN_GAP_MS) {
    return 'New Episodes';
  }
  if (row.addedAt.getTime() >= windowStart) return 'Recently Added';
  return null;
}

/** "Dec 12" in the server's time zone. */
const releaseDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** The card's "coming soon" info (null when nothing is scheduled), and the badge that announces it. */
export function comingSoonOf(row: Pick<CardRow, 'comingAt' | 'comingSeason'>): { comingSoon: ComingSoon; badge: string } | null {
  if (!row.comingAt) return null;
  const at = row.comingAt instanceof Date ? row.comingAt : new Date(row.comingAt);
  if (Number.isNaN(at.getTime())) return null;
  const seasonNumber = row.comingSeason ?? null;
  const day = releaseDay.format(at);
  return {
    comingSoon: { availableFrom: at.toISOString(), seasonNumber },
    badge: seasonNumber !== null ? `Season ${seasonNumber} on ${day}` : `Coming ${day}`,
  };
}

export function toCard(row: CardRow, genreNames: string[], userState: TitleUserState, now: Date): TitleCard {
  const coming = comingSoonOf(row);
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    year: row.year,
    maturityLevel: row.maturityLevel,
    contentRating: row.contentRating,
    runtimeMinutes: row.type === 'movie' ? row.runtimeMinutes : null,
    seasonCount: row.type === 'show' ? (row.seasonCount ?? 0) : null,
    genres: genreNames,
    images: imageSet(row),
    badge: coming?.badge ?? badgeFor(row, now),
    addedAt: row.addedAt.toISOString(),
    userState,
    comingSoon: coming?.comingSoon ?? null,
  };
}

export const EMPTY_USER_STATE: TitleUserState = { inMyList: false, rating: null, progress: null };

/**
 * Per-profile state for many titles in one statement: My List membership, rating and progress. Progress is
 * that of the profile's most recent activity on the title: the movie, or the latest episode — a completed
 * episode means the "next up" episode (0, not started) or 1 when the show is finished.
 */
export async function loadUserStates(ctx: CatalogContext, ids: string[]): Promise<Map<string, TitleUserState>> {
  const out = new Map<string, TitleUserState>();
  if (!ids.length) return out;
  const profileId = ctx.viewer.profileId;
  const cur = alias(episodes, 'cur_ep');
  const next = alias(episodes, 'next_ep');
  const result = await ctx.db.execute<{
    id: string;
    in_list: boolean;
    rating: 'down' | 'up' | 'love' | null;
    position_ms: number | null;
    duration_ms: number | null;
    completed: boolean | null;
    is_episode: boolean | null;
    has_next: boolean | null;
  }>(sql`
    select t.id,
      exists (select 1 from ${myList} where ${myList.profileId} = ${profileId} and ${myList.titleId} = t.id) as in_list,
      (select ${titleRatings.rating} from ${titleRatings}
        where ${titleRatings.profileId} = ${profileId} and ${titleRatings.titleId} = t.id) as rating,
      p.position_ms, p.duration_ms, p.completed, p.is_episode, p.has_next
    from unnest(${sql.param(ids)}::uuid[]) as t(id)
    left join lateral (
      select ${watchProgress.positionMs} as position_ms,
        ${progressDurationMs(watchProgress, sql`coalesce(${cur.runtimeMinutes}, (select ${titles.runtimeMinutes} from ${titles} where ${titles.id} = t.id))`)} as duration_ms,
        ${watchProgress.completed} as completed, ${watchProgress.episodeId} is not null as is_episode,
        (${watchProgress.completed} and ${cur.id} is not null and exists (
          select 1 from ${episodes} as ${next}
          where ${next.titleId} = t.id and ${episodeIsAfter(next, cur.seasonNumber, cur.episodeNumber)} and ${episodeAvailable(next)}
        )) as has_next
      from ${watchProgress}
      left join ${episodes} as ${cur} on ${cur.id} = ${watchProgress.episodeId}
      where ${watchProgress.profileId} = ${profileId} and ${watchProgress.titleId} = t.id
      order by ${watchProgress.updatedAt} desc
      limit 1
    ) p on true
  `);
  for (const r of result.rows) {
    let progress: number | null = null;
    if (r.completed !== null) {
      if (r.completed) progress = r.is_episode && r.has_next ? 0 : 1;
      else progress = progressRatio(r.position_ms ?? 0, r.duration_ms ?? 0);
    }
    out.set(r.id, { inMyList: r.in_list, rating: r.rating, progress });
  }
  return out;
}

/**
 * Cards for `ids`, in the given order. Ids are expected to come from a visibility-filtered query; ids that no
 * longer exist are skipped.
 */
export async function loadCards(ctx: CatalogContext, ids: string[]): Promise<Map<string, TitleCard>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, TitleCard>();
  if (!unique.length) return out;
  const [rows, genreRows, states] = await Promise.all([
    // The join is load-bearing: drizzle renders select-list columns unqualified in single-table queries, which
    // would turn the correlated `seasonCount` subquery's "titles"."id" into the subquery's own "id".
    ctx.db
      .select(cardColumns)
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(inArray(titles.id, unique)),
    ctx.db
      .select({ titleId: titleGenres.titleId, name: genres.name })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(inArray(titleGenres.titleId, unique))
      .orderBy(asc(titleGenres.titleId), asc(titleGenres.sortOrder), asc(genres.name)),
    loadUserStates(ctx, unique),
  ]);
  const genresByTitle = new Map<string, string[]>();
  for (const g of genreRows) {
    const list = genresByTitle.get(g.titleId);
    if (list) list.push(g.name);
    else genresByTitle.set(g.titleId, [g.name]);
  }
  for (const row of rows) {
    out.set(row.id, toCard(row, genresByTitle.get(row.id) ?? [], states.get(row.id) ?? EMPTY_USER_STATE, ctx.now));
  }
  return out;
}

/** Ordered cards for ordered ids (convenience for single-list endpoints). */
export async function cardsInOrder(ctx: CatalogContext, ids: string[]): Promise<TitleCard[]> {
  const cards = await loadCards(ctx, ids);
  return ids.map((id) => cards.get(id)).filter((c): c is TitleCard => !!c);
}
