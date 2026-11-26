import type { MetadataProvider, TitleType } from '@viaucloudy/contracts';

/**
 * Provider-neutral metadata model. TMDB / TVDB responses are mapped into this shape (tmdb-mapper.ts,
 * tvdb-mapper.ts), merged (cross-fill) and then written to the database by apply.ts.
 */

/** Artwork on a provider CDN, chosen by the mapper. `source` + `id` identify it for the local image cache. */
export interface RemoteImage {
  source: MetadataProvider;
  /** Stable identifier used to derive the cache key (TMDB file path, TVDB URL). */
  id: string;
  /** Absolute download URL. */
  url: string;
}

export interface NormalizedGenre {
  name: string;
  slug: string;
  tmdbId: number | null;
}

export type CreditRole = 'cast' | 'director' | 'creator' | 'writer' | 'producer';

export interface NormalizedCredit {
  role: CreditRole;
  name: string;
  character: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  image: RemoteImage | null;
}

export interface NormalizedSeason {
  seasonNumber: number;
  name: string | null;
  overview: string | null;
  airDate: string | null;
  poster: RemoteImage | null;
  tmdbId: number | null;
  tvdbId: number | null;
}

export interface NormalizedEpisode {
  seasonNumber: number;
  episodeNumber: number;
  name: string | null;
  overview: string | null;
  airDate: string | null;
  runtimeMinutes: number | null;
  still: RemoteImage | null;
  tmdbId: number | null;
  tvdbId: number | null;
}

export interface NormalizedCollection {
  tmdbId: number;
  name: string;
  overview: string | null;
  poster: RemoteImage | null;
  backdrop: RemoteImage | null;
  /** Position of this title inside the collection (release order). */
  sortOrder: number;
}

export interface TitleImages {
  poster: RemoteImage | null;
  backdrop: RemoteImage | null;
  thumb: RemoteImage | null;
  logo: RemoteImage | null;
}

export interface NormalizedTitle {
  provider: MetadataProvider;
  type: TitleType;
  tmdbId: number | null;
  tvdbId: number | null;
  imdbId: string | null;
  title: string | null;
  originalTitle: string | null;
  overview: string | null;
  tagline: string | null;
  releaseDate: string | null;
  endDate: string | null;
  status: string | null;
  runtimeMinutes: number | null;
  originalLanguage: string | null;
  countries: string[];
  studios: string[];
  popularity: number | null;
  voteAverage: number | null;
  voteCount: number | null;
  /** Certification per ISO-3166-1 alpha-2 country, e.g. { US: 'PG-13', GB: '12A' }. */
  contentRatings: Record<string, string>;
  trailerYoutubeKey: string | null;
  genres: NormalizedGenre[];
  credits: NormalizedCredit[];
  images: TitleImages;
  collection: NormalizedCollection | null;
  /** Shows only; null when not fetched (e.g. cross-fill source). */
  seasons: NormalizedSeason[] | null;
  episodes: NormalizedEpisode[] | null;
}

/** Library-level preferences used when fetching / choosing localized data. */
export interface FetchContext {
  /** ISO-639-1, optionally with region ("en", "pt-BR"). */
  language: string;
  /** ISO-3166-1 alpha-2 ("US"). */
  country: string;
}

// ---- small helpers ----------------------------------------------------------------------------------------

export const MAX_CAST = 20;

/** Trim; empty → null. */
export function text(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t.length ? t : null;
}

/** Accept "YYYY-MM-DD" (or an ISO timestamp) → "YYYY-MM-DD"; anything else → null. */
export function isoDate(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  if (year < 1870 || year > 2200) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export const yearOf = (date: string | null): number | null => (date ? Number(date.slice(0, 4)) : null);

/** Largest value of a Postgres `integer` (provider ids, vote counts). */
export const INT4_MAX = 2_147_483_647;

/** Positive integer that fits an `integer` column, or null (providers use 0 for "unknown"). */
export function positiveInt(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null;
  const rounded = Math.round(n);
  return rounded > 0 && rounded <= INT4_MAX ? rounded : null;
}

/** Largest value of a Postgres `smallint` (runtimes, season / episode numbers). */
export const SMALLINT_MAX = 32_767;

/**
 * Positive integer that fits a `smallint` column, else null. Provider data is untrusted: one absurd runtime
 * must not abort the whole metadata transaction.
 */
export function smallPositiveInt(value: unknown): number | null {
  const n = positiveInt(value);
  return n !== null && n <= SMALLINT_MAX ? n : null;
}

/** Season / episode number usable as a key (0 = specials / pilots). */
export const isEpisodeNumber = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= SMALLINT_MAX;

export function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** IMDB ids look like tt0123456. */
export function imdbId(value: string | null | undefined): string | null {
  const t = text(value);
  return t && /^tt\d{5,10}$/.test(t) ? t : null;
}

/** URL-safe ASCII slug. */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Sort title: strip a leading English article ("The Office" → "Office"). */
export function sortTitleOf(title: string): string {
  const stripped = title.trim().replace(/^(the|a|an)\s+(?=\S)/i, '');
  return stripped.length ? stripped : title.trim();
}

/** Extract a YouTube video id from a watch / short / embed URL (or accept a bare id). */
export function youtubeKey(value: string | null | undefined): string | null {
  const t = text(value);
  if (!t) return null;
  if (/^[\w-]{11}$/.test(t)) return t;
  const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|v\/)|youtu\.be\/)([\w-]{11})/.exec(t);
  return m ? m[1]! : null;
}

/** De-duplicate preserving first occurrence. */
export function unique<T>(items: Iterable<T>, key: (item: T) => unknown = (x) => x): T[] {
  const seen = new Set<unknown>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

// ---- genres ------------------------------------------------------------------------------------------------

/**
 * TMDB's TV genres combine two movie genres ("Action & Adventure") and TVDB uses slightly different names.
 * Canonicalising keeps one "Science Fiction" row on the home page whether the title came from a movie or a
 * show, TMDB or TVDB. Keys are lower-cased English names.
 */
const GENRE_ALIASES: Record<string, string[]> = {
  'action & adventure': ['Action', 'Adventure'],
  'sci-fi & fantasy': ['Science Fiction', 'Fantasy'],
  'war & politics': ['War', 'Politics'],
  'sci-fi': ['Science Fiction'],
  'science-fiction': ['Science Fiction'],
  children: ['Kids'],
  'mini-series': ['Miniseries'],
};

/**
 * Turn a provider genre into one or more canonical genres. `englishName` is used for the slug (stable across
 * library languages); `displayName` is what new rows are called (localized when the provider localizes).
 */
export function canonicalGenres(englishName: string, displayName: string, tmdbId: number | null): NormalizedGenre[] {
  const alias = GENRE_ALIASES[englishName.trim().toLowerCase()];
  if (alias) return alias.map((name) => ({ name, slug: slugify(name), tmdbId: alias.length === 1 ? tmdbId : null }));
  const slug = slugify(englishName);
  if (!slug) return [];
  return [{ name: displayName.trim() || englishName.trim(), slug, tmdbId }];
}

// ---- certification -----------------------------------------------------------------------------------------

/** Pick the certification for the library country, falling back to the US rating. */
export function pickContentRating(ratings: Record<string, string>, country: string): string | null {
  return ratings[country.toUpperCase()] ?? ratings.US ?? null;
}

// ---- cross-fill ----------------------------------------------------------------------------------------------

/** What the primary provider is missing that the other provider might have. */
export function missingForCrossFill(t: NormalizedTitle, country: string): string[] {
  const missing: string[] = [];
  if (!t.overview) missing.push('overview');
  if (!t.images.logo) missing.push('logo');
  if (!t.images.backdrop) missing.push('backdrop');
  if (!t.images.poster) missing.push('poster');
  if (!t.contentRatings[country.toUpperCase()]) missing.push('contentRating');
  if (t.voteAverage === null) missing.push('votes');
  return missing;
}

/**
 * Fill gaps in `primary` from `secondary` (same title on the other provider). Never overrides values the
 * primary has; seasons/episodes always come from the primary.
 */
export function crossFill(primary: NormalizedTitle, secondary: NormalizedTitle): NormalizedTitle {
  const ratings = { ...secondary.contentRatings, ...primary.contentRatings };
  return {
    ...primary,
    tmdbId: primary.tmdbId ?? secondary.tmdbId,
    tvdbId: primary.tvdbId ?? secondary.tvdbId,
    imdbId: primary.imdbId ?? secondary.imdbId,
    title: primary.title ?? secondary.title,
    originalTitle: primary.originalTitle ?? secondary.originalTitle,
    overview: primary.overview ?? secondary.overview,
    tagline: primary.tagline ?? secondary.tagline,
    releaseDate: primary.releaseDate ?? secondary.releaseDate,
    endDate: primary.endDate ?? secondary.endDate,
    runtimeMinutes: primary.runtimeMinutes ?? secondary.runtimeMinutes,
    originalLanguage: primary.originalLanguage ?? secondary.originalLanguage,
    countries: primary.countries.length ? primary.countries : secondary.countries,
    studios: primary.studios.length ? primary.studios : secondary.studios,
    // TMDB popularity/votes are on a consistent scale across the catalog; prefer them when available.
    popularity: secondary.provider === 'tmdb' && secondary.popularity !== null ? secondary.popularity : (primary.popularity ?? secondary.popularity),
    voteAverage: primary.voteAverage ?? secondary.voteAverage,
    voteCount: primary.voteCount ?? secondary.voteCount,
    contentRatings: ratings,
    trailerYoutubeKey: primary.trailerYoutubeKey ?? secondary.trailerYoutubeKey,
    genres: primary.genres.length ? primary.genres : secondary.genres,
    credits: primary.credits.length ? primary.credits : secondary.credits,
    images: {
      poster: primary.images.poster ?? secondary.images.poster,
      backdrop: primary.images.backdrop ?? secondary.images.backdrop,
      logo: primary.images.logo ?? secondary.images.logo,
      thumb: primary.images.thumb ?? secondary.images.thumb,
    },
  };
}

/**
 * Mappers only set `thumb` from titled 16:9 art (so cross-fill can prefer the other provider's titled art);
 * once merging is done the plain backdrop becomes the thumb fallback.
 */
export function finalizeImages(t: NormalizedTitle): NormalizedTitle {
  return { ...t, images: { ...t.images, thumb: t.images.thumb ?? t.images.backdrop } };
}
