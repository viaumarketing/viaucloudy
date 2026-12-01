import { createHash } from 'node:crypto';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { Billboard, CatalogType, HomeResponse, NewAndPopularResponse, Row, RowItem, TitleCard } from '@viaucloudy/contracts';
import { libraries, titles } from '../../db/schema';
import { titleVisibility } from '../../services/visibility';
import { loadCards } from './cards';
import { isoDay, typeCondition, type CatalogContext } from './context';
import { playTargetFor } from './episodes';
import {
  collectionRowsBatch,
  genreRowsBatch,
  homeCollections,
  ROW_LIMIT,
  rowBuilders,
  rowIds,
  TOP10_SIZE,
  visibleGenreCounts,
  type RowIds,
} from './rows';

/** Genre rows on the home page. */
const HOME_GENRE_ROWS = 8;
/** Genres kids profiles see first. */
export const KIDS_GENRE_SLUGS = ['animation', 'family', 'kids'];
/** Billboard candidates: the most popular N plus the most recently added M titles that have a backdrop. */
const BILLBOARD_POPULAR = 15;
const BILLBOARD_RECENT = 8;

/** Turns row pages (ids) into Rows with ONE card hydration for every title on the page. */
async function hydrateRows(ctx: CatalogContext, pages: Array<RowIds | null>, extraIds: string[] = []): Promise<{ rows: Row[]; cards: Map<string, TitleCard> }> {
  const present = pages.filter((p): p is RowIds => !!p && p.ids.length > 0);
  const cards = await loadCards(ctx, [...present.flatMap((p) => p.ids), ...extraIds]);
  const rows: Row[] = [];
  for (const page of present) {
    const items: RowItem[] = [];
    for (const id of page.ids) {
      const card = cards.get(id);
      if (card) items.push({ ...card, ...page.extras.get(id) });
    }
    if (items.length) rows.push({ ...page.header, items, hasMore: page.nextCursor !== null, nextCursor: page.nextCursor });
  }
  return { rows, cards };
}

/**
 * Billboard: a deterministic pick (hash of profile + UTC day + filter) among popular and recent titles with a
 * backdrop, so it changes daily but not on every refresh.
 */
async function billboardPick(ctx: CatalogContext, type: CatalogType) {
  const columns = {
    id: titles.id,
    type: titles.type,
    overview: titles.overview,
    tagline: titles.tagline,
    trailerYoutubeKey: titles.trailerYoutubeKey,
  };
  const base = () =>
    ctx.db
      .select(columns)
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(and(...titleVisibility(ctx.viewer), typeCondition(type), isNotNull(titles.backdropKey)));
  const [popular, recent] = await Promise.all([
    base().orderBy(desc(titles.popularity), desc(titles.id)).limit(BILLBOARD_POPULAR),
    base().orderBy(desc(titles.addedAt), desc(titles.id)).limit(BILLBOARD_RECENT),
  ]);
  const candidates = [...new Map([...popular, ...recent].map((c) => [c.id, c])).values()].sort((a, b) => a.id.localeCompare(b.id));
  if (!candidates.length) return null;
  const digest = createHash('sha256').update(`${ctx.viewer.profileId}:${isoDay(ctx.now)}:${type}`).digest();
  const pick = candidates[digest.readUInt32BE(0) % candidates.length]!;
  const playTarget = await playTargetFor(ctx, pick);
  return playTarget ? { ...pick, playTarget } : null;
}

/** Picks the genre rows: the biggest genres; kids profiles get Animation / Family / Kids first. */
function pickHomeGenres(ctx: CatalogContext, counts: Awaited<ReturnType<typeof visibleGenreCounts>>) {
  if (!ctx.viewer.isKids) return { kidGenres: [], otherGenres: counts.slice(0, HOME_GENRE_ROWS) };
  const kidGenres = KIDS_GENRE_SLUGS.map((slug) => counts.find((g) => g.slug === slug)).filter((g): g is (typeof counts)[number] => !!g);
  const otherGenres = counts.filter((g) => !KIDS_GENRE_SLUGS.includes(g.slug)).slice(0, Math.max(0, HOME_GENRE_ROWS - kidGenres.length));
  return { kidGenres, otherGenres };
}

/**
 * GET /catalog/home. Every row's ids are fetched in parallel (genre and collection rows batched into one query
 * each), then all cards are hydrated at once.
 */
export async function buildHome(ctx: CatalogContext, type: CatalogType): Promise<HomeResponse> {
  const b = rowBuilders;
  const [billboard, continueRow, top10, myList, fresh, upcoming, newEpisodes, because, trending, collectionRows, genreRows] = await Promise.all([
    billboardPick(ctx, type),
    rowIds(ctx, b.continueDef(ctx, type), undefined, ROW_LIMIT),
    rowIds(ctx, b.top10Def(type), undefined, TOP10_SIZE),
    rowIds(ctx, b.myListRow(ctx, type), undefined, ROW_LIMIT),
    rowIds(ctx, b.newReleasesRow(ctx, type), undefined, ROW_LIMIT),
    rowIds(ctx, b.upcomingRow(type), undefined, ROW_LIMIT),
    type === 'movies' ? null : rowIds(ctx, b.newEpisodesRow(ctx, type), undefined, ROW_LIMIT),
    b.becauseSource(ctx, type).then((source) => (source ? rowIds(ctx, b.becauseRow(ctx, source, type), undefined, ROW_LIMIT) : null)),
    rowIds(ctx, b.trendingRow(type), undefined, ROW_LIMIT),
    homeCollections(ctx).then((list) => collectionRowsBatch(ctx, list, type, ROW_LIMIT)),
    visibleGenreCounts(ctx, type).then(async (counts) => {
      const { kidGenres, otherGenres } = pickHomeGenres(ctx, counts);
      const pages = await genreRowsBatch(ctx, [...kidGenres, ...otherGenres], type, ROW_LIMIT);
      return { kids: pages.slice(0, kidGenres.length), others: pages.slice(kidGenres.length) };
    }),
  ]);

  const ordered: Array<RowIds | null> = ctx.viewer.isKids
    ? [continueRow, myList, ...genreRows.kids, top10, fresh, upcoming, newEpisodes, because, trending, ...collectionRows, ...genreRows.others]
    : [continueRow, top10, myList, fresh, upcoming, newEpisodes, because, trending, ...collectionRows, ...genreRows.others];

  const { rows, cards } = await hydrateRows(ctx, ordered, billboard ? [billboard.id] : []);
  const card = billboard ? cards.get(billboard.id) : undefined;
  const hero: Billboard | null =
    billboard && card
      ? {
          ...card,
          overview: billboard.overview,
          tagline: billboard.tagline,
          trailerYoutubeKey: billboard.trailerYoutubeKey,
          playTarget: billboard.playTarget,
        }
      : null;
  return { billboard: hero, rows };
}

/** GET /catalog/new-and-popular */
export async function buildNewAndPopular(ctx: CatalogContext, serverName: string): Promise<NewAndPopularResponse> {
  const b = rowBuilders;
  const fresh = { ...b.newReleasesRow(ctx, 'all'), title: `New on ${serverName}` };
  const pages = await Promise.all([
    rowIds(ctx, fresh, undefined, ROW_LIMIT),
    rowIds(ctx, b.upcomingRow('all'), undefined, ROW_LIMIT),
    rowIds(ctx, b.comingRow(ctx, 'all'), undefined, ROW_LIMIT),
    rowIds(ctx, b.top10Def('movies'), undefined, TOP10_SIZE),
    rowIds(ctx, b.top10Def('shows'), undefined, TOP10_SIZE),
  ]);
  const { rows } = await hydrateRows(ctx, pages);
  return { rows };
}
