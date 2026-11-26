import type { MatchCandidate } from '../../services/types';
import { fromAlpha3Country, fromTvdbLanguage, toTvdbLanguage } from './locale';
import type { ScoringCandidate } from './matching';
import {
  canonicalGenres,
  imdbId,
  isEpisodeNumber,
  isoDate,
  MAX_CAST,
  positiveInt,
  smallPositiveInt,
  text,
  unique,
  yearOf,
  youtubeKey,
  type FetchContext,
  type NormalizedCredit,
  type NormalizedEpisode,
  type NormalizedSeason,
  type NormalizedTitle,
  type RemoteImage,
} from './model';
import {
  TVDB_ARTWORK,
  type TvdbArtwork,
  type TvdbCharacter,
  type TvdbEpisode,
  type TvdbRemoteId,
  type TvdbSearchResult,
  type TvdbSeriesExtended,
  type TvdbTranslation,
} from './tvdb-types';

const ARTWORK_HOST = 'https://artworks.thetvdb.com';
const MAX_CREW = 5;

/** TVDB image fields are usually absolute URLs, but older records carry "/banners/…" or bare relative paths. */
export function tvdbImage(value: string | null | undefined): RemoteImage | null {
  const v = text(value);
  if (!v) return null;
  let url: string;
  if (/^https?:\/\//i.test(v)) url = v.replace(/^http:/i, 'https:');
  else if (v.startsWith('/')) url = `${ARTWORK_HOST}${v}`;
  else url = `${ARTWORK_HOST}/banners/${v}`;
  if (!/\.(jpe?g|png|webp)(\?.*)?$/i.test(url)) return null;
  return { source: 'tvdb', id: url, url };
}

/** IMDB / TMDB ids from TVDB remote ids (matched by source name, with the numeric type as fallback). */
export function tvdbRemoteIds(remoteIds: TvdbRemoteId[] | null | undefined): { imdbId: string | null; tmdbId: number | null } {
  let imdb: string | null = null;
  let tmdb: number | null = null;
  for (const r of remoteIds ?? []) {
    const source = (r.sourceName ?? '').toLowerCase();
    if (!imdb && (source === 'imdb' || r.type === 2)) imdb = imdbId(r.id);
    else if (!tmdb && (source.includes('themoviedb') || r.type === 12)) tmdb = positiveInt(r.id);
  }
  return { imdbId: imdb, tmdbId: tmdb };
}

function translation(list: TvdbTranslation[] | null | undefined, languages: string[], field: 'name' | 'overview' | 'tagline'): string | null {
  for (const lang of languages) {
    const hit = (list ?? []).find((t) => t.language === lang && !t.isAlias && text(t[field]));
    if (hit) return text(hit[field]);
  }
  return null;
}

const byScore = (a: TvdbArtwork, b: TvdbArtwork) => (b.score ?? 0) - (a.score ?? 0) || (b.width ?? 0) - (a.width ?? 0);

function pickArtwork(artworks: TvdbArtwork[], type: number, languages: Array<string | null>, accept: (a: TvdbArtwork) => boolean = () => true) {
  const list = artworks.filter((a) => a.type === type && tvdbImage(a.image) && accept(a));
  for (const lang of languages) {
    const hit = list.filter((a) => (a.language ?? null) === lang).sort(byScore)[0];
    if (hit) return tvdbImage(hit.image);
  }
  return null;
}

/**
 * Artwork choice (type ids per GET /artwork/types):
 *  - poster (2): library language, English, language-less; else the series' primary image
 *  - backdrop (3): language-less / textless preferred
 *  - thumb: a background WITH a language (titled 16:9 art)
 *  - logo (23 clearlogo): library language, English, language-less
 */
export function chooseTvdbImages(series: TvdbSeriesExtended, artworks: TvdbArtwork[], ctx: FetchContext) {
  const lang = toTvdbLanguage(ctx.language);
  const langs = lang === 'eng' ? ['eng'] : [lang, 'eng'];
  return {
    poster: pickArtwork(artworks, TVDB_ARTWORK.seriesPoster, [...langs, null]) ?? tvdbImage(series.image),
    backdrop:
      pickArtwork(artworks, TVDB_ARTWORK.seriesBackground, [null], (a) => a.includesText !== true) ??
      pickArtwork(artworks, TVDB_ARTWORK.seriesBackground, [null, ...langs]),
    thumb: pickArtwork(artworks, TVDB_ARTWORK.seriesBackground, langs),
    logo: pickArtwork(artworks, TVDB_ARTWORK.seriesClearLogo, [...langs, null]),
  };
}

function characterRole(c: TvdbCharacter): NormalizedCredit['role'] | null {
  const t = (c.peopleType ?? '').toLowerCase();
  if (t === 'actor' || c.type === 3) return 'cast';
  if (t === 'director' || c.type === 1) return 'director';
  if (t === 'writer' || c.type === 2) return 'writer';
  if (t === 'creator' || c.type === 6) return 'creator';
  return null;
}

const ROLE_ORDER: Record<NormalizedCredit['role'], number> = { cast: 0, creator: 1, director: 2, writer: 3, producer: 4 };

function tvdbCredits(characters: TvdbCharacter[] | null | undefined): NormalizedCredit[] {
  // Cast first (featured, then TVDB's sort order), then creators, directors, writers.
  const rank = (c: TvdbCharacter) => ROLE_ORDER[characterRole(c) ?? 'producer'];
  const sorted = [...(characters ?? [])].sort(
    (a, b) =>
      rank(a) - rank(b) || Number(b.isFeatured === true) - Number(a.isFeatured === true) || (a.sort ?? 999) - (b.sort ?? 999),
  );
  const credits: NormalizedCredit[] = [];
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  for (const c of sorted) {
    const role = characterRole(c);
    const name = text(c.personName);
    const peopleId = positiveInt(c.peopleId);
    if (!role || !name || !peopleId) continue;
    const key = `${role}:${peopleId}`;
    if (seen.has(key)) continue;
    const limit = role === 'cast' ? MAX_CAST : MAX_CREW;
    if ((counts[role] ?? 0) >= limit) continue;
    seen.add(key);
    counts[role] = (counts[role] ?? 0) + 1;
    credits.push({
      role,
      name,
      character: role === 'cast' ? text(c.name) : null,
      tmdbId: null,
      tvdbId: peopleId,
      image: tvdbImage(c.personImgURL),
    });
  }
  return credits;
}

function seasonsAndEpisodes(series: TvdbSeriesExtended, episodes: TvdbEpisode[]): { seasons: NormalizedSeason[]; episodes: NormalizedEpisode[] } {
  // Only the default ordering (usually "Aired Order", id 1) — DVD/absolute orderings would duplicate numbers.
  const defaultType = series.defaultSeasonType ?? 1;
  const refs = (series.seasons ?? []).filter((s) => (s.type?.id !== undefined ? s.type.id === defaultType : s.type?.type === 'official'));
  const outEpisodes: NormalizedEpisode[] = unique(
    episodes.filter((e) => isEpisodeNumber(e.seasonNumber) && isEpisodeNumber(e.number)),
    (e) => `${e.seasonNumber}x${e.number}`,
  ).map((e) => ({
    seasonNumber: e.seasonNumber,
    episodeNumber: e.number,
    name: text(e.name),
    overview: text(e.overview),
    airDate: isoDate(e.aired),
    runtimeMinutes: smallPositiveInt(e.runtime),
    still: tvdbImage(e.image),
    tmdbId: null,
    tvdbId: positiveInt(e.id),
  }));

  // Season air date = first aired episode of the season.
  const firstAired = new Map<number, string>();
  for (const e of outEpisodes) {
    if (!e.airDate) continue;
    const cur = firstAired.get(e.seasonNumber);
    if (!cur || e.airDate < cur) firstAired.set(e.seasonNumber, e.airDate);
  }
  // Seasons without any episode (e.g. an empty "Specials" placeholder) are not created.
  const numbers = unique(outEpisodes.map((e) => e.seasonNumber));
  const seasons: NormalizedSeason[] = numbers.sort((a, b) => a - b).map((n) => {
    const ref = refs.find((s) => s.number === n);
    return {
      seasonNumber: n,
      name: text(ref?.name),
      overview: null,
      airDate: firstAired.get(n) ?? null,
      poster: tvdbImage(ref?.image),
      tmdbId: null,
      tvdbId: positiveInt(ref?.id),
    };
  });
  return { seasons, episodes: outEpisodes };
}

/** TVDB "score" is an unbounded engagement count; squash it onto a TMDB-like popularity scale. */
export const tvdbPopularity = (score: number | null | undefined): number | null =>
  typeof score === 'number' && score > 0 ? Math.round(Math.log10(1 + score) * 10 * 100) / 100 : null;

/**
 * Map a TVDB series (extended, with translations) + its episodes (already merged into the preferred language)
 * into the normalized model. `episodes === null` skips seasons (cross-fill source).
 */
export function mapTvdbSeries(
  s: TvdbSeriesExtended,
  ctx: FetchContext,
  extra: { episodes: TvdbEpisode[] | null; artworks?: TvdbArtwork[] },
): NormalizedTitle {
  const lang = toTvdbLanguage(ctx.language);
  const langs = lang === 'eng' ? ['eng'] : [lang, 'eng'];
  const names = s.translations?.nameTranslations;
  const overviews = s.translations?.overviewTranslations;
  const primaryName = (names ?? []).find((t) => t.isPrimary && text(t.name))?.name;
  const releaseDate = isoDate(s.firstAired);
  const status = text(s.status?.name);
  const remote = tvdbRemoteIds(s.remoteIds);

  const ratings: Record<string, string> = {};
  for (const r of s.contentRatings ?? []) {
    const country = fromAlpha3Country(r.country);
    const name = text(r.name);
    if (country && name && !ratings[country]) ratings[country] = name;
  }

  const networks = [s.originalNetwork, s.latestNetwork, ...(s.companies ?? []).filter((c) => /network/i.test(c.companyType?.companyTypeName ?? ''))];
  const studios = [...(s.companies ?? []).filter((c) => /studio|production/i.test(c.companyType?.companyTypeName ?? ''))];

  const trailers = (s.trailers ?? [])
    .map((t) => ({ key: youtubeKey(t.url), language: t.language ?? null }))
    .filter((t): t is { key: string; language: string | null } => !!t.key);
  const trailer =
    langs.map((l) => trailers.find((t) => t.language === l)).find(Boolean) ?? trailers[0] ?? null;

  const country = fromAlpha3Country(s.originalCountry);
  const mapped = extra.episodes ? seasonsAndEpisodes(s, extra.episodes) : null;

  return {
    provider: 'tvdb',
    type: 'show',
    tmdbId: remote.tmdbId,
    tvdbId: s.id,
    imdbId: remote.imdbId,
    title: translation(names, langs, 'name') ?? text(s.name),
    originalTitle: text(primaryName) ?? text(s.name),
    overview: translation(overviews, langs, 'overview') ?? (lang === 'eng' || !s.originalLanguage || s.originalLanguage === lang ? text(s.overview) : null),
    tagline: translation(names, langs, 'tagline'),
    releaseDate,
    endDate: /ended/i.test(status ?? '') ? isoDate(s.lastAired) : null,
    status,
    runtimeMinutes: smallPositiveInt(s.averageRuntime),
    originalLanguage: fromTvdbLanguage(s.originalLanguage),
    countries: country ? [country] : [],
    studios: unique([...networks, ...studios].map((c) => text(c?.name)).filter((n): n is string => !!n)).slice(0, 5),
    popularity: tvdbPopularity(s.score),
    voteAverage: null,
    voteCount: null,
    contentRatings: ratings,
    trailerYoutubeKey: trailer?.key ?? null,
    genres: unique((s.genres ?? []).flatMap((g) => (g.name ? canonicalGenres(g.name, g.name, null) : [])), (g) => g.slug),
    credits: tvdbCredits(s.characters),
    images: chooseTvdbImages(s, extra.artworks ?? s.artworks ?? [], ctx),
    collection: null,
    seasons: mapped?.seasons ?? null,
    episodes: mapped?.episodes ?? null,
  };
}

/**
 * Merge episodes fetched in the library language with the English list: TVDB leaves untranslated names /
 * overviews empty, so English fills the gaps (by episode id).
 */
export function mergeEpisodeTranslations(preferred: TvdbEpisode[], english: TvdbEpisode[]): TvdbEpisode[] {
  if (!english.length) return preferred;
  if (!preferred.length) return english;
  const en = new Map(english.map((e) => [e.id, e]));
  const merged = preferred.map((e) => {
    const fallback = en.get(e.id);
    return fallback ? { ...e, name: text(e.name) ?? fallback.name, overview: text(e.overview) ?? fallback.overview } : e;
  });
  const ids = new Set(preferred.map((e) => e.id));
  return [...merged, ...english.filter((e) => !ids.has(e.id))];
}

export function tvdbCandidate(r: TvdbSearchResult, language: string): (MatchCandidate & ScoringCandidate) | null {
  const id = positiveInt(r.tvdb_id ?? r.id?.replace(/^\D+-/, ''));
  if (!id) return null;
  const lang = toTvdbLanguage(language);
  const title = text(r.translations?.[lang]) ?? text(r.translations?.eng) ?? text(r.name);
  if (!title) return null;
  return {
    provider: 'tvdb',
    providerId: id,
    type: r.type === 'movie' ? 'movie' : 'show',
    title,
    originalTitle: text(r.name),
    aliases: (r.aliases ?? []).filter((a): a is string => typeof a === 'string'),
    year: positiveInt(r.year) ?? yearOf(isoDate(r.first_air_time)),
    overview: text(r.overviews?.[lang]) ?? text(r.overviews?.eng) ?? text(r.overview),
    posterUrl: tvdbImage(r.image_url)?.url ?? tvdbImage(r.thumbnail)?.url ?? null,
    popularity: 0,
  };
}
