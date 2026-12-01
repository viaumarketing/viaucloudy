import { z } from 'zod';
import { Id, IsoDate, IsoDateTime } from './common';
import { Quality, TitleRating, TitleType } from './enums';
import { CreditPerson, Episode, Genre, ImageSet, SeasonSummary, TitleCard, TitleUserState } from './media';

/**
 * Contracts for the `catalog` domain — the streaming-app browsing experience (home rows, billboard, browse,
 * details, search, My List, ratings, viewing history). Owned by apps/server/src/modules/catalog.
 * See docs/API.md (section "catalog"). Every endpoint requires a selected profile and an active subscription;
 * results are always filtered by the profile's maturity level and the plan's libraries.
 */

// ---------------------------------------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------------------------------------

/** Restricts a listing to movies or shows. */
export const CatalogType = z.enum(['all', 'movies', 'shows']);
export type CatalogType = z.infer<typeof CatalogType>;

export const RowKind = z.enum([
  'standard',
  'continue_watching',
  'top10',
  'my_list',
  'genre',
  'collection',
  'because_you_watched',
  'new_episodes',
]);
export type RowKind = z.infer<typeof RowKind>;

/** Where to resume a Continue Watching item. */
export const ContinueInfo = z.object({
  /** Episode to play (shows) — the in-progress episode or the next one after the last completed. */
  episodeId: Id.nullable(),
  /** "S2:E5 · Episode name" for shows, null for movies. */
  episodeLabel: z.string().nullable(),
  positionMs: z.number().int().min(0),
  durationMs: z.number().int().min(0),
  /** 0..1 (0 for a next episode that has not been started). */
  progress: z.number().min(0).max(1),
});
export type ContinueInfo = z.infer<typeof ContinueInfo>;

/** A card inside a row: Top 10 rows carry `rank` (1..10), Continue Watching rows carry `continue`. */
export const RowItem = TitleCard.extend({
  rank: z.number().int().min(1).optional(),
  continue: ContinueInfo.optional(),
});
export type RowItem = z.infer<typeof RowItem>;

/**
 * Row ids are self-describing and can be paginated with GET /catalog/rows/{rowId}:
 *   continue | top10 | mylist | new | new-episodes | trending | coming | upcoming
 *   genre:<slug> | collection:<uuid> | because:<titleId>
 * optionally suffixed with `@movies` / `@shows` when the row was built for a filtered home page.
 */
export const ROW_ID_PATTERN =
  /^(?:continue|top10|mylist|new|new-episodes|trending|coming|upcoming|genre:[a-z0-9]+(?:-[a-z0-9]+)*|collection:[0-9a-f-]{36}|because:[0-9a-f-]{36})(?:@(?:movies|shows))?$/;
export const RowId = z.string().max(120).regex(ROW_ID_PATTERN, 'Unknown row id');
export type RowId = z.infer<typeof RowId>;

export const Row = z.object({
  id: z.string(),
  title: z.string(),
  kind: RowKind,
  items: z.array(RowItem),
  hasMore: z.boolean(),
  /** Pass to GET /catalog/rows/{id}?cursor= to load the next page (null when `hasMore` is false). */
  nextCursor: z.string().nullable(),
});
export type Row = z.infer<typeof Row>;

/**
 * What the big "Play" button does. Labels: `Play` / `Resume` (movies), `Play S1:E1`, `Resume S2:E3`
 * (shows: in-progress episode, else the next one after the last completed, else the first episode).
 */
export const PlayTarget = z.object({
  titleId: Id,
  episodeId: Id.nullable(),
  /** Start position (ms) to pass to POST /playback/start. */
  positionMs: z.number().int().min(0),
  label: z.string(),
});
export type PlayTarget = z.infer<typeof PlayTarget>;

/** The hero at the top of the home page. Stable per profile per day. */
export const Billboard = TitleCard.extend({
  overview: z.string().nullable(),
  tagline: z.string().nullable(),
  trailerYoutubeKey: z.string().nullable(),
  playTarget: PlayTarget,
});
export type Billboard = z.infer<typeof Billboard>;

export const TitleCardList = z.array(TitleCard);
export type TitleCardList = z.infer<typeof TitleCardList>;

/** Opaque pagination cursor (as returned in `nextCursor`). */
export const CatalogCursor = z.string().min(1).max(2000);

const limit = (def: number, max: number) => z.coerce.number().int().min(1).max(max).default(def);

// ---------------------------------------------------------------------------------------------------------
// Home, rows, new & popular
// ---------------------------------------------------------------------------------------------------------

/** GET /catalog/home?type= */
export const HomeQuery = z.object({ type: CatalogType.default('all') });
export type HomeQuery = z.input<typeof HomeQuery>;

export const HomeResponse = z.object({
  billboard: Billboard.nullable(),
  rows: z.array(Row),
});
export type HomeResponse = z.infer<typeof HomeResponse>;

/** GET /catalog/rows/{rowId} */
export const RowParams = z.object({ rowId: RowId });
export type RowParams = z.infer<typeof RowParams>;

export const RowPageQuery = z.object({
  cursor: CatalogCursor.optional(),
  limit: limit(20, 50),
});
export type RowPageQuery = z.input<typeof RowPageQuery>;

/** One page of a row (the row's id/title/kind are repeated so "See all" screens can render a header). */
export const RowPage = z.object({
  id: z.string(),
  title: z.string(),
  kind: RowKind,
  items: z.array(RowItem),
  nextCursor: z.string().nullable(),
});
export type RowPage = z.infer<typeof RowPage>;

/** GET /catalog/new-and-popular — New on the server, Coming this week, Top 10 movies, Top 10 shows. */
export const NewAndPopularResponse = z.object({ rows: z.array(Row) });
export type NewAndPopularResponse = z.infer<typeof NewAndPopularResponse>;

// ---------------------------------------------------------------------------------------------------------
// Browse & genres
// ---------------------------------------------------------------------------------------------------------

export const BrowseSort = z.enum(['added', 'title', 'year', 'popularity']);
export type BrowseSort = z.infer<typeof BrowseSort>;

/** Genre slug, e.g. "science-fiction". */
export const GenreSlug = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Expected a genre slug');

/**
 * GET /catalog/browse — sorts: `added` (newest first), `title` (A→Z), `year` (newest first),
 * `popularity` (most popular first). Cursors are bound to the sort they were issued for.
 */
export const BrowseQuery = z.object({
  type: CatalogType.default('all'),
  genre: GenreSlug.optional(),
  sort: BrowseSort.default('added'),
  cursor: CatalogCursor.optional(),
  limit: limit(40, 100),
});
export type BrowseQuery = z.input<typeof BrowseQuery>;

export const TitleCardPage = z.object({
  items: z.array(TitleCard),
  nextCursor: z.string().nullable(),
});
export type TitleCardPage = z.infer<typeof TitleCardPage>;

/** GET /catalog/genres?type= → genres that have at least one visible title, A→Z. */
export const GenresQuery = z.object({ type: CatalogType.default('all') });
export type GenresQuery = z.input<typeof GenresQuery>;

export const GenreList = z.array(Genre);
export type GenreList = z.infer<typeof GenreList>;

// ---------------------------------------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------------------------------------

export const TitleParams = z.object({ id: Id });
export type TitleParams = z.infer<typeof TitleParams>;

export const TitleCollectionRef = z.object({ id: Id, name: z.string() });
export type TitleCollectionRef = z.infer<typeof TitleCollectionRef>;

/** GET /titles/{id} */
export const TitleDetail = TitleCard.extend({
  overview: z.string().nullable(),
  tagline: z.string().nullable(),
  originalTitle: z.string().nullable(),
  releaseDate: IsoDate.nullable(),
  endDate: IsoDate.nullable(),
  status: z.string().nullable(),
  countries: z.array(z.string()),
  studios: z.array(z.string()),
  voteAverage: z.number().nullable(),
  trailerYoutubeKey: z.string().nullable(),
  /** Top 15 billed cast members. */
  cast: z.array(CreditPerson),
  /** Directors, creators and writers. */
  crew: z.array(CreditPerson),
  /** Shows: seasons that have episodes, in order, specials (season 0) last. Empty for movies. */
  seasons: z.array(SeasonSummary),
  playTarget: PlayTarget.nullable(),
  userState: TitleUserState,
  /** Qualities the viewer can pick: up to the best file's resolution, capped by the plan. */
  availableQualities: z.array(Quality),
  /** Distinct audio / subtitle languages across the title's files (ISO 639-1 where available). */
  audioLanguages: z.array(z.string()),
  subtitleLanguages: z.array(z.string()),
  collections: z.array(TitleCollectionRef),
});
export type TitleDetail = z.infer<typeof TitleDetail>;

/** GET /titles/{id}/seasons/{seasonNumber} (0 = specials) */
export const SeasonParams = z.object({
  id: Id,
  seasonNumber: z.coerce.number().int().min(0).max(9999),
});
export type SeasonParams = z.infer<typeof SeasonParams>;

export const SeasonEpisodes = z.object({
  season: SeasonSummary,
  episodes: z.array(Episode),
});
export type SeasonEpisodes = z.infer<typeof SeasonEpisodes>;

/** GET /titles/{id}/similar?limit= */
export const SimilarQuery = z.object({ limit: limit(20, 50) });
export type SimilarQuery = z.input<typeof SimilarQuery>;

/** PUT /titles/{id}/rating — `null` clears the rating. */
export const RateTitleRequest = z.object({ rating: TitleRating.nullable() });
export type RateTitleRequest = z.infer<typeof RateTitleRequest>;

// ---------------------------------------------------------------------------------------------------------
// Search & people
// ---------------------------------------------------------------------------------------------------------

/** GET /search?q=&limit= — empty `q` returns popular titles. */
export const SearchQuery = z.object({
  q: z.string().max(200).default(''),
  limit: limit(30, 60),
});
export type SearchQuery = z.input<typeof SearchQuery>;

export const PersonSummary = z.object({
  id: Id,
  name: z.string(),
  profileImage: z.string().nullable(),
});
export type PersonSummary = z.infer<typeof PersonSummary>;

export const SearchResponse = z.object({
  /** Matching titles (exact / prefix matches first, typo tolerant), then titles of matching people. */
  results: z.array(TitleCard),
  people: z.array(PersonSummary),
  /** Query completions: genre names and title words. */
  suggestions: z.array(z.string()),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

/** GET /people/{id} — 404 when the person appears in no title the profile may see. */
export const PersonParams = z.object({ id: Id });
export type PersonParams = z.infer<typeof PersonParams>;

export const PersonDetail = PersonSummary.extend({ titles: z.array(TitleCard) });
export type PersonDetail = z.infer<typeof PersonDetail>;

// ---------------------------------------------------------------------------------------------------------
// My List, Continue Watching, history
// ---------------------------------------------------------------------------------------------------------

/** GET /my-list?cursor=&limit= (most recently added first) */
export const MyListQuery = z.object({
  cursor: CatalogCursor.optional(),
  limit: limit(40, 100),
});
export type MyListQuery = z.input<typeof MyListQuery>;

/** PUT / DELETE /my-list/{titleId}, DELETE /continue-watching/{titleId} */
export const TitleIdParams = z.object({ titleId: Id });
export type TitleIdParams = z.infer<typeof TitleIdParams>;

/** GET /history?cursor=&limit= */
export const HistoryQuery = z.object({
  cursor: CatalogCursor.optional(),
  limit: limit(40, 100),
});
export type HistoryQuery = z.input<typeof HistoryQuery>;

/** One viewing (a `watch_history` row): a movie or an episode watched substantially. */
export const HistoryEntry = z.object({
  id: Id,
  titleId: Id,
  type: TitleType,
  episodeId: Id.nullable(),
  title: z.string(),
  /** "S1:E3 · Episode name" for episodes, null for movies. */
  episodeLabel: z.string().nullable(),
  watchedAt: IsoDateTime,
  /** Artwork of the title. */
  images: ImageSet,
  /** Episode still (16:9) when the entry is an episode and one exists. */
  still: z.string().nullable(),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

export const HistoryPage = z.object({
  items: z.array(HistoryEntry),
  nextCursor: z.string().nullable(),
});
export type HistoryPage = z.infer<typeof HistoryPage>;
