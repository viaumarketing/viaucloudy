import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, pk, ts, updatedAt } from './_shared';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** A folder set on the NAS that is scanned for media (e.g. /media/movies). */
export const libraries = pgTable('libraries', {
  id: pk(),
  name: text('name').notNull(),
  type: text('type', { enum: ['movies', 'shows'] }).notNull(),
  /** Absolute paths inside the container (must live under MEDIA_ROOTS). */
  paths: text('paths').array().notNull(),
  /** Preferred metadata source. Movies default to TMDB, shows to TVDB (with TMDB fallback). */
  metadataProvider: text('metadata_provider', { enum: ['tmdb', 'tvdb'] }).notNull(),
  language: text('language').notNull().default('en'), // metadata language (ISO-639-1)
  country: text('country').notNull().default('US'), // certification country
  isEnabled: boolean('is_enabled').notNull().default(true),
  watchForChanges: boolean('watch_for_changes').notNull().default(true),
  scanIntervalMinutes: integer('scan_interval_minutes').notNull().default(360),
  lastScanStartedAt: ts('last_scan_started_at'),
  lastScanCompletedAt: ts('last_scan_completed_at'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Movies and shows ("titles") — the unit users browse. */
export const titles = pgTable(
  'titles',
  {
    id: pk(),
    libraryId: uuid('library_id')
      .notNull()
      .references(() => libraries.id, { onDelete: 'cascade' }),
    type: text('type', { enum: ['movie', 'show'] }).notNull(),
    title: text('title').notNull(),
    originalTitle: text('original_title'),
    sortTitle: text('sort_title').notNull(),
    overview: text('overview'),
    tagline: text('tagline'),
    year: smallint('year'),
    releaseDate: date('release_date'), // first air date for shows
    endDate: date('end_date'), // shows that ended
    status: text('status'), // "Returning Series", "Ended", "Released" ...
    runtimeMinutes: smallint('runtime_minutes'),
    contentRating: text('content_rating'), // raw certification, e.g. "PG-13", "TV-MA"
    maturityLevel: smallint('maturity_level').notNull().default(18), // see contracts/maturity.ts
    originalLanguage: text('original_language'),
    countries: text('countries').array().notNull().default(sql`'{}'::text[]`),
    studios: text('studios').array().notNull().default(sql`'{}'::text[]`),
    tmdbId: integer('tmdb_id'),
    tvdbId: integer('tvdb_id'),
    imdbId: text('imdb_id'),
    popularity: doublePrecision('popularity').notNull().default(0),
    voteAverage: real('vote_average'),
    voteCount: integer('vote_count'),
    /** Image keys (see modules/metadata image cache). */
    posterKey: text('poster_key'),
    backdropKey: text('backdrop_key'),
    thumbKey: text('thumb_key'),
    logoKey: text('logo_key'),
    trailerYoutubeKey: text('trailer_youtube_key'),
    /** Folder of a show / file directory of a movie, relative to nothing (absolute container path). */
    folderPath: text('folder_path'),
    metadataProvider: text('metadata_provider', { enum: ['tmdb', 'tvdb'] }),
    metadataStatus: text('metadata_status', { enum: ['pending', 'matched', 'unmatched', 'failed', 'locked'] })
      .notNull()
      .default('pending'),
    metadataUpdatedAt: ts('metadata_updated_at'),
    /** When true, automatic refreshes never overwrite admin-edited fields. */
    isLocked: boolean('is_locked').notNull().default(false),
    /** Hidden from catalog (e.g. no playable files left). */
    isHidden: boolean('is_hidden').notNull().default(false),
    /**
     * Release date set by an admin: before it the title is "Coming soon" — listed in the Coming Soon row, search and
     * on its own page with the date, but not playable and left out of every other row. Null = available.
     */
    availableFrom: ts('available_from'),
    /** Date the most recent playable file/episode was added (drives "Recently Added" / "New Episodes"). */
    lastMediaAddedAt: ts('last_media_added_at'),
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(original_title, ''))`,
    ),
    addedAt: ts('added_at').notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('titles_library_idx').on(t.libraryId),
    index('titles_type_idx').on(t.type),
    index('titles_tmdb_idx').on(t.tmdbId),
    index('titles_tvdb_idx').on(t.tvdbId),
    index('titles_added_idx').on(t.addedAt),
    index('titles_popularity_idx').on(t.popularity),
    index('titles_search_idx').using('gin', t.searchVector),
    index('titles_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
    // Catalog search also uses the accent/case-folded trigram index `titles_title_folded_trgm_idx`. drizzle-kit
    // cannot serialise that expression, so it lives in src/db/search-indexes.ts + drizzle/0002_search_fold_indexes.sql.
    uniqueIndex('titles_folder_uq').on(t.libraryId, t.folderPath),
  ],
);

export const genres = pgTable(
  'genres',
  {
    id: pk(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    tmdbId: integer('tmdb_id'),
  },
  (t) => [uniqueIndex('genres_slug_uq').on(t.slug)],
);

export const titleGenres = pgTable(
  'title_genres',
  {
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    genreId: uuid('genre_id')
      .notNull()
      .references(() => genres.id, { onDelete: 'cascade' }),
    sortOrder: smallint('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.titleId, t.genreId] }), index('title_genres_genre_idx').on(t.genreId)],
);

export const people = pgTable(
  'people',
  {
    id: pk(),
    name: text('name').notNull(),
    tmdbId: integer('tmdb_id'),
    tvdbId: integer('tvdb_id'),
    profileKey: text('profile_key'),
  },
  (t) => [
    uniqueIndex('people_tmdb_uq').on(t.tmdbId),
    uniqueIndex('people_tvdb_uq').on(t.tvdbId),
    // Name search uses `people_name_folded_trgm_idx` (see src/db/search-indexes.ts — not expressible in drizzle-kit).
  ],
);

export const titleCredits = pgTable(
  'title_credits',
  {
    id: pk(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['cast', 'director', 'creator', 'writer', 'producer'] }).notNull(),
    character: text('character'),
    sortOrder: smallint('sort_order').notNull().default(0),
  },
  (t) => [index('title_credits_title_idx').on(t.titleId), index('title_credits_person_idx').on(t.personId)],
);

export const seasons = pgTable(
  'seasons',
  {
    id: pk(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    seasonNumber: smallint('season_number').notNull(), // 0 = specials
    name: text('name').notNull(),
    overview: text('overview'),
    airDate: date('air_date'),
    posterKey: text('poster_key'),
    tmdbId: integer('tmdb_id'),
    tvdbId: integer('tvdb_id'),
    /** Release date of this season (admin): its episodes are not playable before it. Null = available. */
    availableFrom: ts('available_from'),
    /** Hidden by an admin: viewers never see the season or its episodes (rows, title page, next up, playback). */
    isHidden: boolean('is_hidden').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('seasons_title_number_uq').on(t.titleId, t.seasonNumber)],
);

export const episodes = pgTable(
  'episodes',
  {
    id: pk(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    seasonNumber: smallint('season_number').notNull(),
    episodeNumber: smallint('episode_number').notNull(),
    name: text('name').notNull(),
    overview: text('overview'),
    airDate: date('air_date'),
    runtimeMinutes: smallint('runtime_minutes'),
    stillKey: text('still_key'),
    tmdbId: integer('tmdb_id'),
    tvdbId: integer('tvdb_id'),
    /** Skip-intro / skip-credits markers (ms). Set by admins or detection. */
    introStartMs: integer('intro_start_ms'),
    introEndMs: integer('intro_end_ms'),
    creditsStartMs: integer('credits_start_ms'),
    /**
     * Where the markers came from: `manual` (admin — detection never overwrites them), `chapters` (named chapters
     * in the file) or `fingerprint` (audio shared with other episodes of the season); null = none found yet.
     */
    markersSource: text('markers_source', { enum: ['manual', 'chapters', 'fingerprint'] }),
    /** When detection last looked at this episode; null = pending (also when a newer file was added since). */
    markersCheckedAt: ts('markers_checked_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('episodes_title_se_uq').on(t.titleId, t.seasonNumber, t.episodeNumber),
    index('episodes_season_idx').on(t.seasonId),
  ],
);

export type AudioStreamInfo = {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number;
  channelLayout: string | null;
  bitrate: number | null;
  isDefault: boolean;
};

export type SubtitleStreamInfo = {
  index: number;
  codec: string; // subrip, ass, mov_text, hdmv_pgs_subtitle, dvd_subtitle, webvtt ...
  language: string | null;
  title: string | null;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired: boolean;
  /** Text subtitles can be converted to WebVTT; image subtitles (PGS/VobSub) need burn-in. */
  isText: boolean;
};

/** A playable file on disk. A movie or episode may have several (editions / qualities). */
export const mediaFiles = pgTable(
  'media_files',
  {
    id: pk(),
    libraryId: uuid('library_id')
      .notNull()
      .references(() => libraries.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id').references(() => titles.id, { onDelete: 'set null' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'set null' }),
    path: text('path').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    mtimeMs: bigint('mtime_ms', { mode: 'number' }).notNull(),
    container: text('container'), // ffprobe format_name, e.g. "matroska,webm" / "mov,mp4,m4a,3gp,3g2,mj2"
    durationMs: integer('duration_ms'),
    bitrate: integer('bitrate'), // bits/s
    videoCodec: text('video_codec'), // h264, hevc, av1, vp9, mpeg2video ...
    videoProfile: text('video_profile'),
    videoBitDepth: smallint('video_bit_depth'),
    width: integer('width'),
    height: integer('height'),
    frameRate: real('frame_rate'),
    hdr: text('hdr', { enum: ['sdr', 'hdr10', 'hdr10plus', 'dolby_vision', 'hlg'] })
      .notNull()
      .default('sdr'),
    audioStreams: jsonb('audio_streams').$type<AudioStreamInfo[]>().notNull().default([]),
    subtitleStreams: jsonb('subtitle_streams').$type<SubtitleStreamInfo[]>().notNull().default([]),
    edition: text('edition'), // "Director's Cut", "Extended" ... parsed from filename
    /** Parsed from the filename during scanning — used for matching. */
    parsedInfo: jsonb('parsed_info').$type<Record<string, unknown>>().notNull().default({}),
    matchStatus: text('match_status', { enum: ['pending', 'matched', 'unmatched', 'ignored'] })
      .notNull()
      .default('pending'),
    probeError: text('probe_error'),
    isMissing: boolean('is_missing').notNull().default(false), // file vanished since last scan
    addedAt: ts('added_at').notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('media_files_path_uq').on(t.path),
    index('media_files_title_idx').on(t.titleId),
    index('media_files_episode_idx').on(t.episodeId),
    index('media_files_library_idx').on(t.libraryId),
    index('media_files_match_idx').on(t.matchStatus),
  ],
);

/** Sidecar subtitle files next to a media file (Movie.en.srt, Movie.es.forced.ass ...). */
export const externalSubtitles = pgTable(
  'external_subtitles',
  {
    id: pk(),
    mediaFileId: uuid('media_file_id')
      .notNull()
      .references(() => mediaFiles.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    format: text('format').notNull(), // srt, ass, ssa, vtt
    language: text('language'),
    isForced: boolean('is_forced').notNull().default(false),
    isHearingImpaired: boolean('is_hearing_impaired').notNull().default(false),
  },
  (t) => [
    uniqueIndex('external_subtitles_path_uq').on(t.path),
    // Lookups by file (playback start/switch, title detail, scanner sync) and the ON DELETE CASCADE from media_files.
    index('external_subtitles_media_file_idx').on(t.mediaFileId),
  ],
);

/** Curated / provider collections. Featured collections become rows on the home page. */
export const collections = pgTable(
  'collections',
  {
    id: pk(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    kind: text('kind', { enum: ['manual', 'tmdb'] })
      .notNull()
      .default('manual'),
    tmdbCollectionId: integer('tmdb_collection_id'),
    backdropKey: text('backdrop_key'),
    posterKey: text('poster_key'),
    showOnHome: boolean('show_on_home').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('collections_slug_uq').on(t.slug), uniqueIndex('collections_tmdb_uq').on(t.tmdbCollectionId)],
);

export const collectionItems = pgTable(
  'collection_items',
  {
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.titleId] })],
);
