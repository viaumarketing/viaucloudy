import type { MatchCandidate } from '../../services/types';
import { languagePreference } from './locale';
import type { ScoringCandidate } from './matching';
import {
  canonicalGenres,
  finiteNumber,
  imdbId,
  isEpisodeNumber,
  isoDate,
  MAX_CAST,
  positiveInt,
  smallPositiveInt,
  text,
  unique,
  yearOf,
  type FetchContext,
  type NormalizedCollection,
  type NormalizedCredit,
  type NormalizedEpisode,
  type NormalizedGenre,
  type NormalizedSeason,
  type NormalizedTitle,
  type RemoteImage,
} from './model';
import { TMDB_PREVIEW_BASE, tmdbImageUrl } from './tmdb-client';
import type {
  TmdbCollectionDetails,
  TmdbCredits,
  TmdbGenre,
  TmdbImage,
  TmdbImages,
  TmdbMovieDetails,
  TmdbMovieSearchResult,
  TmdbSeasonDetails,
  TmdbTvDetails,
  TmdbTvSearchResult,
  TmdbVideo,
} from './tmdb-types';

const MAX_WRITERS = 8;
const MAX_TV_CREW = 5;
const WRITING_JOBS = new Set(['Screenplay', 'Writer', 'Story', 'Teleplay', 'Novel', 'Author']);
/** release_dates types in order of preference: Theatrical, Digital, Physical, Limited, Premiere, TV. */
const RELEASE_TYPE_PREFERENCE = [3, 4, 5, 2, 1, 6];

export function tmdbImage(path: string | null | undefined): RemoteImage | null {
  const p = text(path);
  if (!p || !p.startsWith('/')) return null;
  return { source: 'tmdb', id: p, url: tmdbImageUrl(p) };
}

const byVotes = (a: TmdbImage, b: TmdbImage) =>
  (b.vote_average ?? 0) - (a.vote_average ?? 0) || (b.vote_count ?? 0) - (a.vote_count ?? 0) || (b.width ?? 0) - (a.width ?? 0);

/** Best-voted image whose language is the first available in `languages` (null = language-less art). */
function pickByLanguage(images: TmdbImage[] | undefined, languages: Array<string | null>, accept: (i: TmdbImage) => boolean = () => true) {
  const list = (images ?? []).filter((i) => typeof i.file_path === 'string' && accept(i));
  for (const lang of languages) {
    const match = list.filter((i) => (i.iso_639_1 ?? null) === lang).sort(byVotes)[0];
    if (match) return match;
  }
  return undefined;
}

/**
 * Artwork choice:
 *  - poster: library language, English, language-less; else the details' poster_path
 *  - backdrop: language-less (no text) preferred; else any; else backdrop_path
 *  - thumb: a backdrop WITH a language (has the title on it); finalizeImages() falls back to the backdrop
 *  - logo: PNG only (SVG logos are skipped), library language then English
 */
export function chooseTmdbImages(images: TmdbImages | undefined, ctx: FetchContext, posterPath?: string | null, backdropPath?: string | null) {
  const langs = languagePreference(ctx.language);
  const poster = pickByLanguage(images?.posters, [...langs, null])?.file_path ?? posterPath;
  const backdrop = pickByLanguage(images?.backdrops, [null, ...langs])?.file_path ?? backdropPath;
  const thumb = pickByLanguage(images?.backdrops, langs)?.file_path;
  const logo = pickByLanguage(images?.logos, [...langs, null], (i) => i.file_path.toLowerCase().endsWith('.png'))?.file_path;
  return { poster: tmdbImage(poster), backdrop: tmdbImage(backdrop), thumb: tmdbImage(thumb), logo: tmdbImage(logo) };
}

/** Official YouTube trailer: library language, then English, then anything; teasers only as a last resort. */
export function chooseTrailer(videos: TmdbVideo[] | undefined, language: string): string | null {
  const youtube = (videos ?? []).filter((v) => v.site === 'YouTube' && typeof v.key === 'string' && v.key.length > 0);
  const langs = languagePreference(language);
  const langRank = (v: TmdbVideo) => {
    const i = langs.indexOf(v.iso_639_1 ?? '');
    return i === -1 ? langs.length : i;
  };
  const rank = (v: TmdbVideo) => [
    v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2,
    langRank(v),
    v.official === false ? 1 : 0,
    -(v.size ?? 0),
    Date.parse(v.published_at ?? '') || Number.MAX_SAFE_INTEGER,
  ];
  const candidates = youtube.filter((v) => v.type === 'Trailer' || v.type === 'Teaser');
  candidates.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! - rb[i]!;
    return 0;
  });
  return candidates[0]?.key ?? null;
}

/** Map TMDB genres to canonical genres, using the English genre list for language-independent slugs. */
export function mapTmdbGenres(genres: TmdbGenre[] | undefined, englishNames: Map<number, string>): NormalizedGenre[] {
  const out = (genres ?? []).flatMap((g) => canonicalGenres(englishNames.get(g.id) ?? g.name ?? '', g.name ?? '', g.id));
  return unique(out, (g) => g.slug);
}

function movieCertifications(details: TmdbMovieDetails): Record<string, string> {
  const out: Record<string, string> = {};
  for (const country of details.release_dates?.results ?? []) {
    const dates = (country.release_dates ?? []).filter((d) => text(d.certification));
    dates.sort((a, b) => {
      const ia = RELEASE_TYPE_PREFERENCE.indexOf(a.type ?? 0);
      const ib = RELEASE_TYPE_PREFERENCE.indexOf(b.type ?? 0);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const cert = text(dates[0]?.certification);
    if (cert && country.iso_3166_1) out[country.iso_3166_1.toUpperCase()] = cert;
  }
  return out;
}

function tvRatings(details: TmdbTvDetails): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of details.content_ratings?.results ?? []) {
    const rating = text(r.rating);
    if (rating && r.iso_3166_1) out[r.iso_3166_1.toUpperCase()] = rating;
  }
  return out;
}

const person = (
  role: NormalizedCredit['role'],
  p: { id: number; name?: string; profile_path?: string | null },
  character: string | null = null,
): NormalizedCredit | null => {
  const name = text(p.name);
  if (!name || !Number.isInteger(p.id)) return null;
  return { role, name, character, tmdbId: p.id, tvdbId: null, image: tmdbImage(p.profile_path) };
};

const compact = <T>(items: Array<T | null>): T[] => items.filter((x): x is T => x !== null);

function movieCredits(credits: TmdbCredits | undefined): NormalizedCredit[] {
  const cast = unique([...(credits?.cast ?? [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)), (c) => c.id)
    .slice(0, MAX_CAST)
    .map((c) => person('cast', c, text(c.character)));
  const crew = credits?.crew ?? [];
  const directors = unique(crew.filter((c) => c.job === 'Director'), (c) => c.id).map((c) => person('director', c));
  const writers = unique(crew.filter((c) => c.department === 'Writing' && WRITING_JOBS.has(c.job ?? '')), (c) => c.id)
    .slice(0, MAX_WRITERS)
    .map((c) => person('writer', c));
  return compact([...cast, ...directors, ...writers]);
}

function tvCredits(details: TmdbTvDetails): NormalizedCredit[] {
  const aggCast = details.aggregate_credits?.cast;
  const cast = aggCast?.length
    ? unique([...aggCast].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)), (c) => c.id)
        .slice(0, MAX_CAST)
        .map((c) => {
          const role = [...(c.roles ?? [])].sort((a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0))[0];
          return person('cast', c, text(role?.character));
        })
    : unique([...(details.credits?.cast ?? [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999)), (c) => c.id)
        .slice(0, MAX_CAST)
        .map((c) => person('cast', c, text(c.character)));
  const creators = unique(details.created_by ?? [], (c) => c.id).map((c) => person('creator', c));
  const aggCrew = [...(details.aggregate_credits?.crew ?? [])].sort((a, b) => (b.total_episode_count ?? 0) - (a.total_episode_count ?? 0));
  const withJob = (jobs: Set<string>) => aggCrew.filter((c) => (c.jobs ?? []).some((j) => jobs.has(j.job ?? '')));
  const directors = unique(withJob(new Set(['Director'])), (c) => c.id).slice(0, MAX_TV_CREW).map((c) => person('director', c));
  const writers = unique(withJob(WRITING_JOBS), (c) => c.id).slice(0, MAX_TV_CREW).map((c) => person('writer', c));
  return compact([...cast, ...creators, ...directors, ...writers]);
}

function mapCollection(details: TmdbMovieDetails, collection: TmdbCollectionDetails | null): NormalizedCollection | null {
  const ref = details.belongs_to_collection;
  if (!ref || !Number.isInteger(ref.id)) return null;
  const name = text(collection?.name) ?? text(ref.name);
  if (!name) return null;
  // Release order inside the collection ("Part 1, Part 2 …"); unknown dates last.
  const parts = [...(collection?.parts ?? [])].sort(
    (a, b) => (Date.parse(a.release_date ?? '') || Number.MAX_SAFE_INTEGER) - (Date.parse(b.release_date ?? '') || Number.MAX_SAFE_INTEGER),
  );
  const index = parts.findIndex((p) => p.id === details.id);
  return {
    tmdbId: ref.id,
    name,
    overview: text(collection?.overview),
    poster: tmdbImage(collection?.poster_path ?? ref.poster_path),
    backdrop: tmdbImage(collection?.backdrop_path ?? ref.backdrop_path),
    sortOrder: index === -1 ? 0 : index,
  };
}

export function mapTmdbMovie(
  d: TmdbMovieDetails,
  ctx: FetchContext,
  extra: { englishGenres: Map<number, string>; collection: TmdbCollectionDetails | null },
): NormalizedTitle {
  const releaseDate = isoDate(d.release_date);
  return {
    provider: 'tmdb',
    type: 'movie',
    tmdbId: d.id,
    tvdbId: positiveInt(d.external_ids?.tvdb_id),
    imdbId: imdbId(d.imdb_id ?? d.external_ids?.imdb_id),
    title: text(d.title),
    originalTitle: text(d.original_title),
    overview: text(d.overview),
    tagline: text(d.tagline),
    releaseDate,
    endDate: null,
    status: text(d.status),
    runtimeMinutes: smallPositiveInt(d.runtime),
    originalLanguage: text(d.original_language),
    countries: unique((d.production_countries ?? []).map((c) => c.iso_3166_1?.toUpperCase()).filter((c): c is string => !!c)).slice(0, 5),
    studios: unique((d.production_companies ?? []).map((c) => text(c.name)).filter((c): c is string => !!c)).slice(0, 5),
    popularity: finiteNumber(d.popularity),
    voteAverage: finiteNumber(d.vote_average) && d.vote_count ? d.vote_average! : null,
    voteCount: positiveInt(d.vote_count),
    contentRatings: movieCertifications(d),
    trailerYoutubeKey: chooseTrailer(d.videos?.results, ctx.language),
    genres: mapTmdbGenres(d.genres, extra.englishGenres),
    credits: movieCredits(d.credits),
    images: chooseTmdbImages(d.images, ctx, d.poster_path, d.backdrop_path),
    collection: mapCollection(d, extra.collection),
    seasons: null,
    episodes: null,
  };
}

export function mapTmdbSeasons(seasons: TmdbSeasonDetails[], details: TmdbTvDetails): { seasons: NormalizedSeason[]; episodes: NormalizedEpisode[] } {
  const refs = new Map((details.seasons ?? []).map((s) => [s.season_number, s]));
  const outSeasons: NormalizedSeason[] = [];
  const outEpisodes: NormalizedEpisode[] = [];
  for (const s of seasons) {
    // Announced seasons without episodes are skipped until TMDB lists their episodes.
    if (!isEpisodeNumber(s.season_number) || !s.episodes?.length) continue;
    const ref = refs.get(s.season_number);
    outSeasons.push({
      seasonNumber: s.season_number,
      name: text(s.name) ?? text(ref?.name),
      overview: text(s.overview) ?? text(ref?.overview),
      airDate: isoDate(s.air_date ?? ref?.air_date),
      poster: tmdbImage(s.poster_path ?? ref?.poster_path),
      tmdbId: positiveInt(s.id ?? ref?.id),
      tvdbId: null,
    });
    for (const e of s.episodes ?? []) {
      if (!isEpisodeNumber(e.episode_number)) continue;
      outEpisodes.push({
        seasonNumber: s.season_number,
        episodeNumber: e.episode_number,
        name: text(e.name),
        overview: text(e.overview),
        airDate: isoDate(e.air_date),
        runtimeMinutes: smallPositiveInt(e.runtime),
        still: tmdbImage(e.still_path),
        tmdbId: positiveInt(e.id),
        tvdbId: null,
      });
    }
  }
  return { seasons: outSeasons, episodes: unique(outEpisodes, (e) => `${e.seasonNumber}x${e.episodeNumber}`) };
}

export function mapTmdbTv(
  d: TmdbTvDetails,
  ctx: FetchContext,
  extra: { englishGenres: Map<number, string>; seasons: TmdbSeasonDetails[] | null },
): NormalizedTitle {
  const releaseDate = isoDate(d.first_air_date);
  const ended = d.status === 'Ended' || d.status === 'Canceled';
  const studios = [...(d.networks ?? []), ...(d.production_companies ?? [])].map((c) => text(c.name)).filter((c): c is string => !!c);
  const mapped = extra.seasons ? mapTmdbSeasons(extra.seasons, d) : null;
  return {
    provider: 'tmdb',
    type: 'show',
    tmdbId: d.id,
    tvdbId: positiveInt(d.external_ids?.tvdb_id),
    imdbId: imdbId(d.external_ids?.imdb_id),
    title: text(d.name),
    originalTitle: text(d.original_name),
    overview: text(d.overview),
    tagline: text(d.tagline),
    releaseDate,
    endDate: ended ? isoDate(d.last_air_date) : null,
    status: text(d.status),
    runtimeMinutes: smallPositiveInt(d.episode_run_time?.[0]) ?? smallPositiveInt(d.last_episode_to_air?.runtime),
    originalLanguage: text(d.original_language),
    countries: unique((d.origin_country ?? []).map((c) => c.toUpperCase())).slice(0, 5),
    studios: unique(studios).slice(0, 5),
    popularity: finiteNumber(d.popularity),
    voteAverage: finiteNumber(d.vote_average) && d.vote_count ? d.vote_average! : null,
    voteCount: positiveInt(d.vote_count),
    contentRatings: tvRatings(d),
    trailerYoutubeKey: chooseTrailer(d.videos?.results, ctx.language),
    genres: mapTmdbGenres(d.genres, extra.englishGenres),
    credits: tvCredits(d),
    images: chooseTmdbImages(d.images, ctx, d.poster_path, d.backdrop_path),
    collection: null,
    seasons: mapped?.seasons ?? null,
    episodes: mapped?.episodes ?? null,
  };
}

// ---- search candidates ------------------------------------------------------------------------------------

export function tmdbMovieCandidate(r: TmdbMovieSearchResult): MatchCandidate & ScoringCandidate {
  return {
    provider: 'tmdb',
    providerId: r.id,
    type: 'movie',
    title: text(r.title) ?? text(r.original_title) ?? `TMDB ${r.id}`,
    originalTitle: text(r.original_title),
    year: yearOf(isoDate(r.release_date)),
    overview: text(r.overview),
    posterUrl: r.poster_path ? `${TMDB_PREVIEW_BASE}${r.poster_path}` : null,
    popularity: finiteNumber(r.popularity) ?? 0,
  };
}

export function tmdbTvCandidate(r: TmdbTvSearchResult): MatchCandidate & ScoringCandidate {
  return {
    provider: 'tmdb',
    providerId: r.id,
    type: 'show',
    title: text(r.name) ?? text(r.original_name) ?? `TMDB ${r.id}`,
    originalTitle: text(r.original_name),
    year: yearOf(isoDate(r.first_air_date)),
    overview: text(r.overview),
    posterUrl: r.poster_path ? `${TMDB_PREVIEW_BASE}${r.poster_path}` : null,
    popularity: finiteNumber(r.popularity) ?? 0,
  };
}

