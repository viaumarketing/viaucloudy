import { and, eq, sql } from 'drizzle-orm';
import type { BrowseSort, CatalogType, HistoryPage, TitleCardPage, TitleRating } from '@viaucloudy/contracts';
import { episodes, genres, libraries, myList, titleRatings, titles, watchHistory, watchProgress } from '../../db/schema';
import { errors } from '../../lib/errors';
import { isTitleVisible, titleVisibility } from '../../services/visibility';
import { cardsInOrder, imageSet } from './cards';
import { episodeLabel, typeCondition, type CatalogContext } from './context';
import { decodeKeysetCursor, encodeKeysetCursor, keyArray, keysetAfter, orderByKeys, type OrderKey } from './keyset';
import { ADDED_KEYS, listTitleIds, POPULARITY_KEYS } from './listing';
import { inGenre, myListRow, rowIds } from './rows';

// ---- browse -----------------------------------------------------------------------------------------------

const sortTitleKey: OrderKey = { expr: sql`lower(${titles.sortTitle})`, dir: 'asc', cast: 'text' };

/** Order keys per browse sort; each ends with the title id so the order is total and pages are stable. */
const BROWSE_KEYS: Record<BrowseSort, OrderKey[]> = {
  added: ADDED_KEYS,
  title: [sortTitleKey, { expr: titles.id, dir: 'asc', cast: 'uuid' }],
  year: [{ expr: sql`coalesce(${titles.year}, 0)`, dir: 'desc', cast: 'int4' }, sortTitleKey, { expr: titles.id, dir: 'asc', cast: 'uuid' }],
  popularity: POPULARITY_KEYS,
};

export async function browse(
  ctx: CatalogContext,
  q: { type: CatalogType; genre?: string; sort: BrowseSort; cursor?: string; limit: number },
): Promise<TitleCardPage> {
  let genreCond;
  if (q.genre) {
    const genre = await ctx.db.query.genres.findFirst({ where: eq(genres.slug, q.genre) });
    if (!genre) throw errors.notFound('Genre');
    genreCond = inGenre(genre.id);
  }
  const keys = BROWSE_KEYS[q.sort];
  // The cursor is bound to the exact listing (sort + filters) it came from.
  const scope = `browse:${q.sort}:${q.type}:${q.genre ?? ''}`;
  const after = decodeKeysetCursor(q.cursor, scope, keys);
  const page = await listTitleIds(ctx, { where: [typeCondition(q.type), genreCond], keys }, { limit: q.limit, after });
  return {
    items: await cardsInOrder(ctx, page.ids),
    nextCursor: page.hasMore ? encodeKeysetCursor(scope, page.keys[page.keys.length - 1]!) : null,
  };
}

// ---- My List --------------------------------------------------------------------------------------------

/** GET /my-list — same listing (and cursors) as the home "My List" row. */
export async function myListPage(ctx: CatalogContext, cursor: string | undefined, limit: number): Promise<TitleCardPage> {
  const page = await rowIds(ctx, myListRow(ctx, 'all'), cursor, limit);
  return { items: await cardsInOrder(ctx, page.ids), nextCursor: page.nextCursor };
}

async function assertVisible(ctx: CatalogContext, titleId: string): Promise<void> {
  // "Coming soon" titles can be added to My List and rated from their page.
  if (!(await isTitleVisible(ctx.db, titleId, ctx.viewer, { includeUpcoming: true }))) throw errors.notFound('Title');
}

/** Idempotent: re-adding keeps the original position in the list. */
export async function addToMyList(ctx: CatalogContext, titleId: string): Promise<void> {
  await assertVisible(ctx, titleId);
  await ctx.db.insert(myList).values({ profileId: ctx.viewer.profileId, titleId }).onConflictDoNothing();
}

/** Idempotent; also works for titles that are no longer visible (so lists can always be cleaned up). */
export async function removeFromMyList(ctx: CatalogContext, titleId: string): Promise<void> {
  await ctx.db.delete(myList).where(and(eq(myList.profileId, ctx.viewer.profileId), eq(myList.titleId, titleId)));
}

// ---- ratings --------------------------------------------------------------------------------------------

export async function rateTitle(ctx: CatalogContext, titleId: string, rating: TitleRating | null): Promise<void> {
  const profileId = ctx.viewer.profileId;
  if (rating === null) {
    await ctx.db.delete(titleRatings).where(and(eq(titleRatings.profileId, profileId), eq(titleRatings.titleId, titleId)));
    return;
  }
  await assertVisible(ctx, titleId);
  await ctx.db
    .insert(titleRatings)
    .values({ profileId, titleId, rating })
    .onConflictDoUpdate({ target: [titleRatings.profileId, titleRatings.titleId], set: { rating, updatedAt: new Date() } });
}

// ---- Continue Watching ----------------------------------------------------------------------------------

/**
 * "Remove from row": flags every progress row of the title for this profile. `updated_at` is kept as is —
 * it orders the profile's activity (which episode is the latest), and hiding must not reorder it.
 * The playback module clears the flag when the title is played again.
 */
export async function hideFromContinueWatching(ctx: CatalogContext, titleId: string): Promise<void> {
  await ctx.db
    .update(watchProgress)
    .set({ hiddenFromContinue: true, updatedAt: sql`${watchProgress.updatedAt}` })
    .where(and(eq(watchProgress.profileId, ctx.viewer.profileId), eq(watchProgress.titleId, titleId)));
}

// ---- history --------------------------------------------------------------------------------------------

const HISTORY_KEYS: OrderKey[] = [
  { expr: watchHistory.watchedAt, dir: 'desc', cast: 'timestamptz' },
  { expr: watchHistory.id, dir: 'desc', cast: 'uuid' },
];

/** GET /history — the profile's viewings, newest first (titles that are no longer visible are left out). */
export async function history(ctx: CatalogContext, cursor: string | undefined, limit: number): Promise<HistoryPage> {
  const after = decodeKeysetCursor(cursor, 'history', HISTORY_KEYS);
  const rows = await ctx.db
    .select({
      id: watchHistory.id,
      titleId: watchHistory.titleId,
      episodeId: watchHistory.episodeId,
      watchedAt: watchHistory.watchedAt,
      title: titles.title,
      type: titles.type,
      posterKey: titles.posterKey,
      backdropKey: titles.backdropKey,
      thumbKey: titles.thumbKey,
      logoKey: titles.logoKey,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      episodeName: episodes.name,
      still: episodes.stillKey,
      k: keyArray(HISTORY_KEYS),
    })
    .from(watchHistory)
    .innerJoin(titles, eq(titles.id, watchHistory.titleId))
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .leftJoin(episodes, eq(episodes.id, watchHistory.episodeId))
    .where(
      and(
        eq(watchHistory.profileId, ctx.viewer.profileId),
        ...titleVisibility(ctx.viewer),
        after ? keysetAfter(HISTORY_KEYS, after) : undefined,
      ),
    )
    .orderBy(...orderByKeys(HISTORY_KEYS))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    items: page.map((r) => ({
      id: r.id,
      titleId: r.titleId,
      type: r.type,
      episodeId: r.episodeId,
      title: r.title,
      episodeLabel: r.seasonNumber !== null && r.episodeNumber !== null ? episodeLabel(r.seasonNumber, r.episodeNumber, r.episodeName) : null,
      watchedAt: r.watchedAt.toISOString(),
      images: imageSet(r),
      still: r.still,
    })),
    nextCursor: rows.length > limit ? encodeKeysetCursor('history', page[page.length - 1]!.k) : null,
  };
}
