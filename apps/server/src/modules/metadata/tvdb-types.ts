/**
 * Subset of TheTVDB v4 response shapes (https://thetvdb.github.io/v4-api/). Everything is optional/nullable:
 * provider data is untrusted and fields come and go between records.
 */

export interface TvdbLinks {
  prev?: string | null;
  self?: string | null;
  next?: string | null;
  total_items?: number;
  page_size?: number;
}

export interface TvdbEnvelope<T> {
  status?: string;
  message?: string;
  data?: T | null;
  links?: TvdbLinks;
}

export interface TvdbRemoteId {
  id: string;
  type?: number;
  sourceName?: string;
}

export interface TvdbSearchResult {
  objectID?: string;
  id?: string; // "series-81189"
  tvdb_id?: string;
  name?: string;
  slug?: string;
  type?: string;
  year?: string;
  first_air_time?: string;
  overview?: string;
  overviews?: Record<string, string>;
  translations?: Record<string, string>;
  aliases?: string[];
  image_url?: string;
  thumbnail?: string;
  primary_language?: string;
  country?: string;
  network?: string;
  status?: string;
  remote_ids?: TvdbRemoteId[];
}

export interface TvdbArtwork {
  id?: number;
  image?: string | null;
  thumbnail?: string | null;
  language?: string | null;
  type?: number;
  score?: number;
  width?: number;
  height?: number;
  includesText?: boolean;
  seasonId?: number | null;
  episodeId?: number | null;
}

export interface TvdbCharacter {
  id?: number;
  name?: string | null;
  peopleId?: number;
  personName?: string | null;
  peopleType?: string;
  type?: number;
  sort?: number;
  isFeatured?: boolean;
  image?: string | null;
  personImgURL?: string | null;
}

export interface TvdbSeasonType {
  id?: number;
  name?: string;
  type?: string; // "official", "dvd", "absolute", "alternate" ...
}

export interface TvdbSeasonRef {
  id: number;
  number: number;
  seriesId?: number;
  type?: TvdbSeasonType;
  name?: string | null;
  image?: string | null;
  imageType?: number;
  year?: string;
}

export interface TvdbContentRating {
  id?: number;
  name?: string;
  country?: string; // alpha-3, lower-case ("usa")
  contentType?: string;
  fullname?: string | null;
}

export interface TvdbCompany {
  id?: number;
  name?: string;
  country?: string;
  primaryCompanyType?: number;
  companyType?: { companyTypeId?: number; companyTypeName?: string };
}

export interface TvdbTranslation {
  name?: string;
  overview?: string;
  tagline?: string;
  language: string;
  isPrimary?: boolean;
  isAlias?: boolean;
}

export interface TvdbTrailer {
  id?: number;
  name?: string;
  url?: string;
  language?: string | null;
}

export interface TvdbSeriesExtended {
  id: number;
  name?: string;
  slug?: string;
  image?: string | null;
  firstAired?: string | null;
  lastAired?: string | null;
  nextAired?: string | null;
  score?: number;
  status?: { id?: number; name?: string | null } | null;
  originalCountry?: string | null;
  originalLanguage?: string | null;
  defaultSeasonType?: number;
  averageRuntime?: number | null;
  overview?: string | null;
  year?: string;
  artworks?: TvdbArtwork[] | null;
  companies?: TvdbCompany[] | null;
  originalNetwork?: TvdbCompany | null;
  latestNetwork?: TvdbCompany | null;
  genres?: Array<{ id?: number; name?: string; slug?: string }> | null;
  trailers?: TvdbTrailer[] | null;
  remoteIds?: TvdbRemoteId[] | null;
  characters?: TvdbCharacter[] | null;
  seasons?: TvdbSeasonRef[] | null;
  contentRatings?: TvdbContentRating[] | null;
  aliases?: Array<{ language?: string; name?: string }> | null;
  translations?: {
    nameTranslations?: TvdbTranslation[] | null;
    overviewTranslations?: TvdbTranslation[] | null;
    alias?: string[] | null;
  } | null;
}

export interface TvdbEpisode {
  id: number;
  seriesId?: number;
  name?: string | null;
  aired?: string | null;
  runtime?: number | null;
  overview?: string | null;
  image?: string | null;
  imageType?: number | null;
  number: number;
  seasonNumber: number;
  absoluteNumber?: number | null;
  finaleType?: string | null;
}

export interface TvdbEpisodesPage {
  series?: { id?: number; name?: string };
  episodes?: TvdbEpisode[] | null;
}

/** Artwork type ids (GET /artwork/types). */
export const TVDB_ARTWORK = {
  seriesBanner: 1,
  seriesPoster: 2,
  seriesBackground: 3,
  seasonPoster: 7,
  episodeScreencap: 11,
  seriesClearArt: 22,
  seriesClearLogo: 23,
} as const;
