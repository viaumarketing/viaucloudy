import { and, asc, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lte, ne, not, or, sql, type SQL } from 'drizzle-orm';
import type { CatalogType, RowItem, RowKind } from '@viaucloudy/contracts';
import {
  collectionItems,
  collections,
  episodes,
  genres,
  libraries,
  myList,
  titleGenres,
  titles,
  watchHistory,
  watchProgress,
} from '../../db/schema';
import { errors } from '../../lib/errors';
import { nextReleaseAt, titleVisibility } from '../../services/visibility';
import {
  BADGE_WINDOW_DAYS,
  DAY_MS,
  daysBefore,
  episodeAvailable,
  episodeLabel,
  isoDay,
  NEW_RELEASES_WINDOW_DAYS,
  progressDurationMs,
  progressRatio,
  TOP10_WINDOW_DAYS,
  typeCondition,
  type CatalogContext,
} from './context';
import { keyArray, decodeKeysetCursor, decodeOffsetCursor, encodeKeysetCursor, encodeOffsetCursor, orderByKeys, type OrderKey } from './keyset';
import { ADDED_KEYS, listTitleIds, POPULARITY_KEYS, type ListingSpec } from './listing';
import { nextEpisodes } from './episodes';

/**
 * Row definitions. A row id is self-describing (`genre:drama@movies`), so any row the home page returns can be
 * paginated later through GET /catalog/rows/{rowId}. Most rows are keyset listings; Continue Watching and
 * Top 10 are computed lists paginated by offset.
 */

export const ROW_LIMIT = 20;
export const TOP10_SIZE = 10;
/** Continue Watching considers at most this many recently active titles. */
const CONTINUE_MAX = 200;

export type RowBase = 'continue' | 'top10' | 'mylist' | 'new' | 'new-episodes' | 'trending' | 'coming' | 'upcoming' | 'genre' | 'collection' | 'because';

export interface ParsedRowId {
  base: RowBase;
  param: string | null;
  type: CatalogType;
}

export function parseRowId(rowId: string): ParsedRowId {
  const m = /^([a-z0-9-]+)(?::([a-z0-9-]+))?(?:@(movies|shows))?$/.exec(rowId);
  if (!m) throw errors.notFound('Row');
  const base = m[1] as RowBase;
  const param = m[2] ?? null;
  const withParam: RowBase[] = ['genre', 'collection', 'because'];
  const known: RowBase[] = ['continue', 'top10', 'mylist', 'new', 'new-episodes', 'trending', 'coming', 'upcoming', ...withParam];
  if (!known.includes(base) || withParam.includes(base) !== (param !== null)) throw errors.notFound('Row');
  return { base, param, type: (m[3] as CatalogType | undefined) ?? 'all' };
}

export const formatRowId = (base: RowBase, param: string | null, type: CatalogType): string =>
  `${base}${param ? `:${param}` : ''}${type === 'all' ? '' : `@${type}`}`;

interface RowHeader {
  id: string;
  title: string;
  kind: RowKind;
}

export type RowDef =
  | (RowHeader & { mode: 'keyset'; spec: ListingSpec; decorate?: (keys: string[]) => Partial<RowItem> })
  | (RowHeader & { mode: 'continue'; type: CatalogType })
  | (RowHeader & { mode: 'top10'; type: CatalogType });

/** Ordered ids of one row page + per-item extras (rank / continue info / badge). */
export interface RowIds {
  header: RowHeader;
  ids: string[];
  extras: Map<string, Partial<RowItem>>;
  nextCursor: string | null;
}

// ---- simple keyset rows ---------------------------------------------------------------------------------

const typed = (type: CatalogType, ...conds: Array<SQL | undefined>) => [typeCondition(type), ...conds];

const top10Title = (type: CatalogType) =>
  type === 'movies' ? 'Top 10 Movies Today' : type === 'shows' ? 'Top 10 Shows Today' : 'Top 10 Today';

const genreRowTitle = (name: string, type: CatalogType) =>
  type === 'movies' ? `${name} Movies` : type === 'shows' ? `${name} Shows` : name;

export function myListRow(ctx: CatalogContext, type: CatalogType): RowDef {
  const addedToList = sql`(select ${myList.addedAt} from ${myList} where ${myList.profileId} = ${ctx.viewer.profileId} and ${myList.titleId} = ${titles.id})`;
  return {
    id: formatRowId('mylist', null, type),
    title: 'My List',
    kind: 'my_list',
    mode: 'keyset',
    spec: {
      includeUpcoming: true,
      // EXISTS (not "subquery is not null") lets Postgres plan a semi-join driven by the profile's list.
      where: typed(
        type,
        exists(sql`(select 1 from ${myList} where ${myList.profileId} = ${ctx.viewer.profileId} and ${myList.titleId} = ${titles.id})`),
      ),
      keys: [
        { expr: addedToList, dir: 'desc', cast: 'timestamptz' },
        { expr: titles.id, dir: 'desc', cast: 'uuid' },
      ],
    },
  };
}

function newReleasesRow(ctx: CatalogContext, type: CatalogType): RowDef {
  return {
    id: formatRowId('new', null, type),
    title: 'New Releases',
    kind: 'standard',
    mode: 'keyset',
    spec: { where: typed(type, gte(titles.addedAt, daysBefore(ctx.now, NEW_RELEASES_WINDOW_DAYS))), keys: ADDED_KEYS },
  };
}

function newEpisodesRow(ctx: CatalogContext, type: CatalogType): RowDef {
  return {
    id: formatRowId('new-episodes', null, type),
    title: 'New Episodes',
    kind: 'new_episodes',
    mode: 'keyset',
    spec: {
      where: typed(
        type,
        eq(titles.type, 'show'),
        gte(titles.lastMediaAddedAt, daysBefore(ctx.now, BADGE_WINDOW_DAYS)),
        // Same rule as the "New Episodes" badge: media arrived clearly after the show was first added.
        sql`${titles.addedAt} < ${titles.lastMediaAddedAt} - interval '1 day'`,
      ),
      keys: [
        { expr: sql`coalesce(${titles.lastMediaAddedAt}, ${titles.addedAt})`, dir: 'desc', cast: 'timestamptz' },
        { expr: titles.id, dir: 'desc', cast: 'uuid' },
      ],
    },
  };
}

function trendingRow(type: CatalogType): RowDef {
  return {
    id: formatRowId('trending', null, type),
    title: 'Trending Now',
    kind: 'standard',
    mode: 'keyset',
    spec: { where: typed(type), keys: POPULARITY_KEYS },
  };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Shows with an episode that has no file yet and airs within the next 7 days (soonest first). */
function comingRow(ctx: CatalogContext, type: CatalogType): RowDef {
  const today = isoDay(ctx.now);
  const tomorrow = isoDay(new Date(ctx.now.getTime() + DAY_MS));
  const weekEnd = isoDay(new Date(ctx.now.getTime() + 7 * DAY_MS));
  const nextAir = sql`(select min(${episodes.airDate}) from ${episodes}
    where ${episodes.titleId} = ${titles.id} and ${episodes.airDate} >= ${today}::date and ${episodes.airDate} < ${weekEnd}::date
      and not ${episodeAvailable()})`;
  return {
    id: formatRowId('coming', null, type),
    title: 'Coming This Week',
    kind: 'standard',
    mode: 'keyset',
    spec: {
      where: typed(type, eq(titles.type, 'show'), sql`${nextAir} is not null`),
      keys: [
        { expr: nextAir, dir: 'asc', cast: 'date' },
        { expr: titles.id, dir: 'asc', cast: 'uuid' },
      ],
    },
    decorate: ([airDate]) => {
      if (airDate === today) return { badge: 'New Episode Today' };
      if (airDate === tomorrow) return { badge: 'New Episode Tomorrow' };
      return { badge: `New Episode ${WEEKDAYS[new Date(`${airDate}T00:00:00Z`).getUTCDay()]}` };
    },
  };
}

/** Scheduled releases (a title, or the next season of a show) whose date has not come yet, soonest first. */
function upcomingRow(type: CatalogType): RowDef {
  return {
    id: formatRowId('upcoming', null, type),
    title: 'Coming Soon',
    kind: 'standard',
    mode: 'keyset',
    spec: {
      includeUpcoming: true,
      where: typed(type, sql`${nextReleaseAt()} is not null`),
      keys: [
        { expr: nextReleaseAt(), dir: 'asc', cast: 'timestamptz' },
        { expr: titles.id, dir: 'asc', cast: 'uuid' },
      ],
    },
  };
}

export const inGenre = (genreId: string) =>
  exists(
    sql`(select 1 from ${titleGenres} where ${titleGenres.titleId} = ${titles.id} and ${titleGenres.genreId} = ${genreId})`,
  );

function genreRow(genre: { id: string; slug: string; name: string }, type: CatalogType): RowDef {
  return {
    id: formatRowId('genre', genre.slug, type),
    title: genreRowTitle(genre.name, type),
    kind: 'genre',
    mode: 'keyset',
    spec: { where: typed(type, inGenre(genre.id)), keys: POPULARITY_KEYS },
  };
}

const collectionSortOrder = (collectionId: string) =>
  sql`(select ${collectionItems.sortOrder} from ${collectionItems} where ${collectionItems.collectionId} = ${collectionId} and ${collectionItems.titleId} = ${titles.id})`;

/** Cursor-compatible with the batched home query (same key values: sort order, then id). */
function collectionRow(collection: { id: string; name: string }, type: CatalogType): RowDef {
  const sortOrder = collectionSortOrder(collection.id);
  return {
    id: formatRowId('collection', collection.id, type),
    title: collection.name,
    kind: 'collection',
    mode: 'keyset',
    spec: {
      where: typed(
        type,
        exists(sql`(select 1 from ${collectionItems} where ${collectionItems.collectionId} = ${collection.id} and ${collectionItems.titleId} = ${titles.id})`),
      ),
      keys: [
        { expr: sortOrder, dir: 'asc', cast: 'int4' },
        { expr: titles.id, dir: 'asc', cast: 'uuid' },
      ],
    },
  };
}

interface BecauseSource {
  id: string;
  title: string;
  genreIds: string[];
}

/** Titles sharing the most genres with `source` (then most popular) that the profile has not watched yet. */
function becauseRow(ctx: CatalogContext, source: BecauseSource, type: CatalogType): RowDef {
  const profileId = ctx.viewer.profileId;
  const overlap = sql`(select count(*)::int from ${titleGenres} where ${titleGenres.titleId} = ${titles.id} and ${inArray(titleGenres.genreId, source.genreIds)})`;
  return {
    id: formatRowId('because', source.id, type),
    title: `Because you watched ${source.title}`,
    kind: 'because_you_watched',
    mode: 'keyset',
    spec: {
      where: typed(
        type,
        ne(titles.id, source.id),
        sql`${overlap} > 0`,
        not(exists(sql`(select 1 from ${watchHistory} where ${watchHistory.profileId} = ${profileId} and ${watchHistory.titleId} = ${titles.id})`)),
        not(exists(sql`(select 1 from ${watchProgress} where ${watchProgress.profileId} = ${profileId} and ${watchProgress.titleId} = ${titles.id})`)),
      ),
      keys: [{ expr: overlap, dir: 'desc', cast: 'int4' }, ...POPULARITY_KEYS],
    },
  };
}

// ---- lookups for parameterised rows ---------------------------------------------------------------------

/** The profile's most recently watched visible title that has genres (history or progress, whichever is newer). */
async function becauseSource(ctx: CatalogContext, type: CatalogType): Promise<BecauseSource | null> {
  const profileId = ctx.viewer.profileId;
  const hasGenres = exists(sql`(select 1 from ${titleGenres} where ${titleGenres.titleId} = ${titles.id})`);
  const genreIds = sql<string[]>`array(select ${titleGenres.genreId}::text from ${titleGenres} where ${titleGenres.titleId} = ${titles.id})`;
  const [fromHistory, fromProgress] = await Promise.all([
    ctx.db
      .select({ id: titles.id, title: titles.title, genreIds, at: watchHistory.watchedAt })
      .from(watchHistory)
      .innerJoin(titles, eq(titles.id, watchHistory.titleId))
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(and(eq(watchHistory.profileId, profileId), ...titleVisibility(ctx.viewer), typeCondition(type), hasGenres))
      .orderBy(desc(watchHistory.watchedAt))
      .limit(1),
    ctx.db
      .select({ id: titles.id, title: titles.title, genreIds, at: watchProgress.updatedAt })
      .from(watchProgress)
      .innerJoin(titles, eq(titles.id, watchProgress.titleId))
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(and(eq(watchProgress.profileId, profileId), ...titleVisibility(ctx.viewer), typeCondition(type), hasGenres))
      .orderBy(desc(watchProgress.updatedAt))
      .limit(1),
  ]);
  const candidates = [fromHistory[0], fromProgress[0]].filter((c): c is NonNullable<typeof c> => !!c);
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.at > a.at ? b : a));
  return { id: best.id, title: best.title, genreIds: best.genreIds };
}

async function becauseSourceById(ctx: CatalogContext, titleId: string): Promise<BecauseSource | null> {
  const [row] = await ctx.db
    .select({
      id: titles.id,
      title: titles.title,
      genreIds: sql<string[]>`array(select ${titleGenres.genreId}::text from ${titleGenres} where ${titleGenres.titleId} = ${titles.id})`,
    })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(eq(titles.id, titleId), ...titleVisibility(ctx.viewer)))
    .limit(1);
  return row && row.genreIds.length ? row : null;
}

/** Genres with their number of visible titles, most titles first. */
export async function visibleGenreCounts(
  ctx: CatalogContext,
  type: CatalogType,
): Promise<Array<{ id: string; slug: string; name: string; count: number }>> {
  return ctx.db
    .select({ id: genres.id, slug: genres.slug, name: genres.name, count: sql<number>`count(*)::int` })
    .from(genres)
    .innerJoin(titleGenres, eq(titleGenres.genreId, genres.id))
    .innerJoin(titles, eq(titles.id, titleGenres.titleId))
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(...titleVisibility(ctx.viewer), typeCondition(type)))
    .groupBy(genres.id)
    .orderBy(desc(sql`count(*)`), asc(genres.name));
}

/** Resolve a row id into its definition (404 for unknown genres/collections or invisible "because" sources). */
export async function resolveRow(ctx: CatalogContext, rowId: string): Promise<RowDef> {
  const { base, param, type } = parseRowId(rowId);
  switch (base) {
    case 'continue':
      return { id: formatRowId(base, null, type), title: continueTitle(ctx), kind: 'continue_watching', mode: 'continue', type };
    case 'top10':
      return { id: formatRowId(base, null, type), title: top10Title(type), kind: 'top10', mode: 'top10', type };
    case 'mylist':
      return myListRow(ctx, type);
    case 'new':
      return newReleasesRow(ctx, type);
    case 'new-episodes':
      return newEpisodesRow(ctx, type);
    case 'trending':
      return trendingRow(type);
    case 'coming':
      return comingRow(ctx, type);
    case 'upcoming':
      return upcomingRow(type);
    case 'genre': {
      const genre = await ctx.db.query.genres.findFirst({ where: eq(genres.slug, param!) });
      if (!genre) throw errors.notFound('Row');
      return genreRow(genre, type);
    }
    case 'collection': {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(param!)) throw errors.notFound('Row');
      const collection = await ctx.db.query.collections.findFirst({ where: eq(collections.id, param!) });
      if (!collection) throw errors.notFound('Row');
      return collectionRow(collection, type);
    }
    case 'because': {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(param!)) throw errors.notFound('Row');
      const source = await becauseSourceById(ctx, param!);
      if (!source) throw errors.notFound('Row');
      return becauseRow(ctx, source, type);
    }
  }
}

const continueTitle = (ctx: CatalogContext) => `Continue Watching for ${ctx.profileName}`;

// ---- Continue Watching ----------------------------------------------------------------------------------

export interface ContinueEntry {
  titleId: string;
  info: NonNullable<RowItem['continue']>;
}

/**
 * The profile's Continue Watching list, most recent activity first. For each title only the latest progress
 * row counts: a movie in progress; a show's in-progress episode, or — when that episode was completed — the
 * next available episode (shows without a next episode are finished and drop out). Titles hidden by the user
 * (hiddenFromContinue on the latest row) and completed movies are excluded.
 */
export async function continueWatching(ctx: CatalogContext, type: CatalogType): Promise<ContinueEntry[]> {
  const latest = ctx.db
    .selectDistinctOn([watchProgress.titleId], {
      titleId: watchProgress.titleId,
      episodeId: watchProgress.episodeId,
      positionMs: watchProgress.positionMs,
      durationMs: watchProgress.durationMs,
      completed: watchProgress.completed,
      hidden: watchProgress.hiddenFromContinue,
      updatedAt: watchProgress.updatedAt,
    })
    .from(watchProgress)
    .where(eq(watchProgress.profileId, ctx.viewer.profileId))
    .orderBy(watchProgress.titleId, desc(watchProgress.updatedAt))
    .as('latest');

  const rows = await ctx.db
    .select({
      titleId: latest.titleId,
      type: titles.type,
      episodeId: latest.episodeId,
      positionMs: latest.positionMs,
      durationMs: progressDurationMs(latest, sql`coalesce(${episodes.runtimeMinutes}, ${titles.runtimeMinutes})`),
      completed: latest.completed,
      seasonNumber: episodes.seasonNumber,
      episodeNumber: episodes.episodeNumber,
      episodeName: episodes.name,
      available: sql<boolean>`${episodes.id} is not null and ${episodeAvailable()}`,
    })
    .from(latest)
    .innerJoin(titles, eq(titles.id, latest.titleId))
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .leftJoin(episodes, eq(episodes.id, latest.episodeId))
    .where(
      and(
        ...titleVisibility(ctx.viewer),
        typeCondition(type),
        eq(latest.hidden, false),
        or(
          and(eq(titles.type, 'movie'), isNull(latest.episodeId), eq(latest.completed, false), gt(latest.positionMs, 0)),
          and(eq(titles.type, 'show'), isNotNull(episodes.id), or(eq(latest.completed, true), gt(latest.positionMs, 0))),
        ),
      ),
    )
    .orderBy(desc(latest.updatedAt), desc(latest.titleId))
    .limit(CONTINUE_MAX);

  // Shows whose latest episode is finished (or whose file vanished) continue with the next episode — one query.
  const needNext = rows.filter((r) => r.type === 'show' && (r.completed || !r.available));
  const next = await nextEpisodes(
    ctx,
    needNext.map((r) => ({ titleId: r.titleId, seasonNumber: r.seasonNumber!, episodeNumber: r.episodeNumber! })),
  );

  const out: ContinueEntry[] = [];
  for (const r of rows) {
    if (r.type === 'movie') {
      out.push({
        titleId: r.titleId,
        info: {
          episodeId: null,
          episodeLabel: null,
          positionMs: r.positionMs,
          durationMs: r.durationMs,
          progress: progressRatio(r.positionMs, r.durationMs),
        },
      });
    } else if (r.completed || !r.available) {
      const n = next.get(r.titleId);
      if (!n) continue; // finished the show
      out.push({
        titleId: r.titleId,
        info: {
          episodeId: n.id,
          episodeLabel: episodeLabel(n.seasonNumber, n.episodeNumber, n.name),
          positionMs: 0,
          durationMs: n.durationMs,
          progress: 0,
        },
      });
    } else {
      out.push({
        titleId: r.titleId,
        info: {
          episodeId: r.episodeId,
          episodeLabel: episodeLabel(r.seasonNumber!, r.episodeNumber!, r.episodeName),
          positionMs: r.positionMs,
          durationMs: r.durationMs,
          progress: progressRatio(r.positionMs, r.durationMs),
        },
      });
    }
  }
  return out;
}

// ---- Top 10 ---------------------------------------------------------------------------------------------

/**
 * Most watched titles of the last 7 days across the whole server (distinct viewers, then plays), topped up by
 * popularity when there is not enough activity. Only titles visible to the viewer are ranked.
 */
export async function top10Ids(ctx: CatalogContext, type: CatalogType): Promise<string[]> {
  const plays = ctx.db
    .select({
      titleId: watchHistory.titleId,
      viewers: sql<number>`count(distinct ${watchHistory.profileId})::int`.as('viewers'),
      plays: sql<number>`count(*)::int`.as('plays'),
    })
    .from(watchHistory)
    .where(gte(watchHistory.watchedAt, daysBefore(ctx.now, TOP10_WINDOW_DAYS)))
    .groupBy(watchHistory.titleId)
    .as('plays');
  const rows = await ctx.db
    .select({ id: titles.id })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .leftJoin(plays, eq(plays.titleId, titles.id))
    .where(and(...titleVisibility(ctx.viewer), typeCondition(type)))
    .orderBy(
      desc(sql`coalesce(${plays.viewers}, 0)`),
      desc(sql`coalesce(${plays.plays}, 0)`),
      desc(titles.popularity),
      desc(titles.id),
    )
    .limit(TOP10_SIZE);
  return rows.map((r) => r.id);
}

// ---- fetching a page of any row -------------------------------------------------------------------------

function header(def: RowDef): RowHeader {
  return { id: def.id, title: def.title, kind: def.kind };
}

function keysetResult(def: Extract<RowDef, { mode: 'keyset' }>, page: { ids: string[]; keys: string[][]; hasMore: boolean }): RowIds {
  const extras = new Map<string, Partial<RowItem>>();
  if (def.decorate) page.ids.forEach((id, i) => extras.set(id, def.decorate!(page.keys[i]!)));
  return {
    header: header(def),
    ids: page.ids,
    extras,
    nextCursor: page.hasMore ? encodeKeysetCursor(def.id, page.keys[page.keys.length - 1]!) : null,
  };
}

function offsetResult(def: RowDef, all: Array<{ id: string; extra: Partial<RowItem> }>, offset: number, limit: number): RowIds {
  const slice = all.slice(offset, offset + limit);
  return {
    header: header(def),
    ids: slice.map((s) => s.id),
    extras: new Map(slice.map((s) => [s.id, s.extra])),
    nextCursor: offset + limit < all.length ? encodeOffsetCursor(def.id, offset + limit) : null,
  };
}

/** One page of a row (ids + extras; hydrate with loadCards). */
export async function rowIds(ctx: CatalogContext, def: RowDef, cursor: string | undefined, limit: number): Promise<RowIds> {
  switch (def.mode) {
    case 'keyset': {
      const after = decodeKeysetCursor(cursor, def.id, def.spec.keys);
      return keysetResult(def, await listTitleIds(ctx, def.spec, { limit, after }));
    }
    case 'continue': {
      const offset = decodeOffsetCursor(cursor, def.id);
      const entries = await continueWatching(ctx, def.type);
      return offsetResult(def, entries.map((e) => ({ id: e.titleId, extra: { continue: e.info } })), offset, limit);
    }
    case 'top10': {
      const offset = decodeOffsetCursor(cursor, def.id);
      const ids = await top10Ids(ctx, def.type);
      return offsetResult(def, ids.map((id, i) => ({ id, extra: { rank: i + 1 } })), offset, limit);
    }
  }
}

// ---- batched rows for the home page ---------------------------------------------------------------------

/**
 * First page of several genre rows in ONE query (row_number() per genre) instead of one query per row.
 * Keys and cursors are identical to `genreRow`, so `nextCursor` continues through GET /catalog/rows.
 */
export async function genreRowsBatch(
  ctx: CatalogContext,
  list: Array<{ id: string; slug: string; name: string }>,
  type: CatalogType,
  limit: number,
): Promise<RowIds[]> {
  if (!list.length) return [];
  const ranked = ctx.db
    .select({
      partition: sql<string>`${titleGenres.genreId}`.as('partition_id'),
      id: sql<string>`${titles.id}`.as('title_id'),
      k: keyArray(POPULARITY_KEYS).as('k'),
      rn: sql<number>`row_number() over (partition by ${titleGenres.genreId} order by ${sql.join(orderByKeys(POPULARITY_KEYS), sql`, `)})`.as('rn'),
    })
    .from(titleGenres)
    .innerJoin(titles, eq(titles.id, titleGenres.titleId))
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(inArray(titleGenres.genreId, list.map((g) => g.id)), ...titleVisibility(ctx.viewer), typeCondition(type)))
    .as('ranked');
  const rows = await ctx.db.select().from(ranked).where(lte(ranked.rn, limit + 1)).orderBy(ranked.partition, ranked.rn);
  return list.map((genre) => partitionResult(genreRow(genre, type), rows.filter((r) => r.partition === genre.id), limit));
}

/** First page of every home collection row in one query (same keys as `collectionRow`). */
export async function collectionRowsBatch(
  ctx: CatalogContext,
  list: Array<{ id: string; name: string }>,
  type: CatalogType,
  limit: number,
): Promise<RowIds[]> {
  if (!list.length) return [];
  const keys: OrderKey[] = [
    { expr: collectionItems.sortOrder, dir: 'asc', cast: 'int4' },
    { expr: titles.id, dir: 'asc', cast: 'uuid' },
  ];
  const ranked = ctx.db
    .select({
      partition: sql<string>`${collectionItems.collectionId}`.as('partition_id'),
      id: sql<string>`${titles.id}`.as('title_id'),
      k: keyArray(keys).as('k'),
      rn: sql<number>`row_number() over (partition by ${collectionItems.collectionId} order by ${sql.join(orderByKeys(keys), sql`, `)})`.as('rn'),
    })
    .from(collectionItems)
    .innerJoin(titles, eq(titles.id, collectionItems.titleId))
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(inArray(collectionItems.collectionId, list.map((c) => c.id)), ...titleVisibility(ctx.viewer), typeCondition(type)))
    .as('ranked');
  const rows = await ctx.db.select().from(ranked).where(lte(ranked.rn, limit + 1)).orderBy(ranked.partition, ranked.rn);
  return list.map((c) => partitionResult(collectionRow(c, type), rows.filter((r) => r.partition === c.id), limit));
}

function partitionResult(def: RowDef, rows: Array<{ id: string; k: string[] }>, limit: number): RowIds {
  const page = rows.slice(0, limit);
  return keysetResult(def as Extract<RowDef, { mode: 'keyset' }>, {
    ids: page.map((r) => r.id),
    keys: page.map((r) => r.k),
    hasMore: rows.length > limit,
  });
}

/** Home collections: showOnHome, by sort order. */
export function homeCollections(ctx: CatalogContext): Promise<Array<{ id: string; name: string }>> {
  return ctx.db
    .select({ id: collections.id, name: collections.name })
    .from(collections)
    .where(eq(collections.showOnHome, true))
    .orderBy(asc(collections.sortOrder), asc(collections.name));
}

export const rowBuilders = {
  continueDef: (ctx: CatalogContext, type: CatalogType): RowDef => ({
    id: formatRowId('continue', null, type),
    title: continueTitle(ctx),
    kind: 'continue_watching',
    mode: 'continue',
    type,
  }),
  top10Def: (type: CatalogType): RowDef => ({ id: formatRowId('top10', null, type), title: top10Title(type), kind: 'top10', mode: 'top10', type }),
  myListRow,
  newReleasesRow,
  newEpisodesRow,
  trendingRow,
  comingRow,
  upcomingRow,
  becauseRow,
  becauseSource,
};
