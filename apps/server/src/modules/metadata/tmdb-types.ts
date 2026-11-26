/**
 * Subset of TMDB v3 response shapes used by the metadata module (https://developer.themoviedb.org/reference).
 * Every field is optional/nullable on purpose: provider data is untrusted and frequently incomplete.
 */

export interface TmdbPaged<T> {
  page?: number;
  results?: T[];
  total_pages?: number;
  total_results?: number;
}

export interface TmdbMovieSearchResult {
  id: number;
  title?: string;
  original_title?: string;
  original_language?: string;
  overview?: string;
  release_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
  adult?: boolean;
}

export interface TmdbTvSearchResult {
  id: number;
  name?: string;
  original_name?: string;
  original_language?: string;
  overview?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
  origin_country?: string[];
  genre_ids?: number[];
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbCastMember {
  id: number;
  name?: string;
  character?: string;
  order?: number;
  profile_path?: string | null;
  known_for_department?: string;
}

export interface TmdbCrewMember {
  id: number;
  name?: string;
  job?: string;
  department?: string;
  profile_path?: string | null;
}

export interface TmdbCredits {
  cast?: TmdbCastMember[];
  crew?: TmdbCrewMember[];
}

export interface TmdbAggregateCast {
  id: number;
  name?: string;
  profile_path?: string | null;
  order?: number;
  total_episode_count?: number;
  roles?: Array<{ character?: string; episode_count?: number }>;
}

export interface TmdbAggregateCrew {
  id: number;
  name?: string;
  profile_path?: string | null;
  department?: string;
  total_episode_count?: number;
  jobs?: Array<{ job?: string; episode_count?: number }>;
}

export interface TmdbVideo {
  key?: string;
  site?: string;
  type?: string;
  official?: boolean;
  iso_639_1?: string | null;
  size?: number;
  published_at?: string;
  name?: string;
}

export interface TmdbImage {
  file_path: string;
  iso_639_1?: string | null;
  width?: number;
  height?: number;
  aspect_ratio?: number;
  vote_average?: number;
  vote_count?: number;
}

export interface TmdbImages {
  posters?: TmdbImage[];
  backdrops?: TmdbImage[];
  logos?: TmdbImage[];
}

export interface TmdbExternalIds {
  imdb_id?: string | null;
  tvdb_id?: number | null;
  wikidata_id?: string | null;
}

export interface TmdbReleaseDates {
  results?: Array<{
    iso_3166_1: string;
    release_dates?: Array<{ certification?: string; type?: number; release_date?: string; iso_639_1?: string }>;
  }>;
}

export interface TmdbContentRatings {
  results?: Array<{ iso_3166_1: string; rating?: string }>;
}

export interface TmdbCollectionRef {
  id: number;
  name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
}

export interface TmdbMovieDetails {
  id: number;
  imdb_id?: string | null;
  title?: string;
  original_title?: string;
  original_language?: string;
  overview?: string | null;
  tagline?: string | null;
  release_date?: string;
  status?: string;
  runtime?: number | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  production_companies?: Array<{ id: number; name?: string; origin_country?: string }>;
  production_countries?: Array<{ iso_3166_1: string; name?: string }>;
  origin_country?: string[];
  belongs_to_collection?: TmdbCollectionRef | null;
  credits?: TmdbCredits;
  videos?: { results?: TmdbVideo[] };
  release_dates?: TmdbReleaseDates;
  images?: TmdbImages;
  external_ids?: TmdbExternalIds;
}

export interface TmdbSeasonRef {
  id?: number;
  season_number: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  episode_count?: number;
  poster_path?: string | null;
}

export interface TmdbTvDetails {
  id: number;
  name?: string;
  original_name?: string;
  original_language?: string;
  overview?: string | null;
  tagline?: string | null;
  first_air_date?: string;
  last_air_date?: string;
  status?: string;
  in_production?: boolean;
  episode_run_time?: number[];
  last_episode_to_air?: { runtime?: number | null } | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: TmdbGenre[];
  created_by?: Array<{ id: number; name?: string; profile_path?: string | null }>;
  networks?: Array<{ id: number; name?: string; origin_country?: string }>;
  production_companies?: Array<{ id: number; name?: string }>;
  origin_country?: string[];
  seasons?: TmdbSeasonRef[];
  credits?: TmdbCredits;
  aggregate_credits?: { cast?: TmdbAggregateCast[]; crew?: TmdbAggregateCrew[] };
  videos?: { results?: TmdbVideo[] };
  content_ratings?: TmdbContentRatings;
  images?: TmdbImages;
  external_ids?: TmdbExternalIds;
}

export interface TmdbEpisode {
  id?: number;
  season_number: number;
  episode_number: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  runtime?: number | null;
  still_path?: string | null;
}

export interface TmdbSeasonDetails {
  id?: number;
  season_number: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  poster_path?: string | null;
  episodes?: TmdbEpisode[];
}

export interface TmdbFindResult {
  movie_results?: TmdbMovieSearchResult[];
  tv_results?: TmdbTvSearchResult[];
}

export interface TmdbCollectionDetails {
  id: number;
  name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  parts?: Array<{ id: number; title?: string; release_date?: string }>;
}
