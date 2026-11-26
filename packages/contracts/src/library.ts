import { z } from 'zod';
import { Id, IsoDate, IsoDateTime, PageQuery, page } from './common';
import { HdrFormat, LibraryType, MetadataProvider, TitleType } from './enums';

/**
 * Contracts for the `library` domain (admin only). Owned by apps/server/src/modules/library. See docs/API.md
 * (section "library") and docs/MEDIA_NAMING.md (how files must be named/organised to be recognised).
 *
 * Language codes produced by the scanner (embedded audio/subtitle streams and sidecar subtitles) are
 * normalised to ISO 639-1 where one exists ("en", "pt-BR", "zh-Hant"); other languages keep their ISO 639-2
 * code ("fil"), unknown/undetermined tracks are `null`.
 */

// ---------------------------------------------------------------------------------------------------------
// Scan status
// ---------------------------------------------------------------------------------------------------------

/** Result of one completed library scan. */
export const ScanSummary = z.object({
  libraryId: Id,
  /** Video files found on disk. */
  filesSeen: z.number().int(),
  /** Files not known before this scan (moves/renames are detected and count as updates). */
  filesAdded: z.number().int(),
  /** Known files that changed (size/mtime), were moved/renamed, re-probed or came back after being missing. */
  filesUpdated: z.number().int(),
  /** Files that vanished during this scan (now flagged `isMissing`). */
  filesMissing: z.number().int(),
  titlesAdded: z.number().int(),
  /** ffprobe failures + unreadable folders/paths. */
  errors: z.number().int(),
  durationMs: z.number().int(),
});
export type ScanSummary = z.infer<typeof ScanSummary>;

export const ScanState = z.enum(['idle', 'queued', 'scanning']);
export type ScanState = z.infer<typeof ScanState>;

/** Live scan progress of a library (kept in server memory). */
export const ScanStatus = z.object({
  libraryId: Id,
  state: ScanState,
  /** 0..1 while probing files; null while walking folders or when idle. */
  progress: z.number().min(0).max(1).nullable(),
  /** Folder (while walking) or file (while probing) currently being processed. */
  currentPath: z.string().nullable(),
  startedAt: IsoDateTime.nullable(),
  /** Summary of the last completed scan since the server started. */
  lastSummary: ScanSummary.nullable(),
});
export type ScanStatus = z.infer<typeof ScanStatus>;

/** GET /admin/libraries/scan-status → one entry per library. */
export const ScanStatusList = z.array(ScanStatus);
export type ScanStatusList = z.infer<typeof ScanStatusList>;

// ---------------------------------------------------------------------------------------------------------
// Libraries
// ---------------------------------------------------------------------------------------------------------

/** A folder set on the NAS (inside MEDIA_ROOTS) that is scanned for movies or shows. */
export const Library = z.object({
  id: Id,
  name: z.string(),
  type: LibraryType,
  /** Absolute container paths (inside MEDIA_ROOTS). */
  paths: z.array(z.string()),
  metadataProvider: MetadataProvider,
  /** Metadata language (ISO 639-1, optionally with region: "en", "pt-BR"). */
  language: z.string(),
  /** Certification country (ISO 3166-1 alpha-2), e.g. "US". */
  country: z.string(),
  isEnabled: z.boolean(),
  watchForChanges: z.boolean(),
  /** Periodic rescan interval; 0 = never (manual / watcher-triggered scans only). */
  scanIntervalMinutes: z.number().int(),
  sortOrder: z.number().int(),
  lastScanStartedAt: IsoDateTime.nullable(),
  lastScanCompletedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /** Movies / shows in this library. */
  titleCount: z.number().int(),
  /** Present (not missing, not ignored) video files. */
  fileCount: z.number().int(),
  /** Present files the scanner could not place (see GET /admin/media-files?status=unmatched). */
  unmatchedCount: z.number().int(),
  /** Files that vanished from disk. */
  missingCount: z.number().int(),
  /** Titles whose metadata provider lookup found no match (fix via the metadata "match" endpoints). */
  unmatchedTitleCount: z.number().int(),
  /** Size of the present files. */
  totalSizeBytes: z.number().int(),
  scan: ScanStatus,
});
export type Library = z.infer<typeof Library>;

export const LibraryList = z.array(Library);
export type LibraryList = z.infer<typeof LibraryList>;

/** ISO 639-1 (or 639-2) language, optionally with a region/script subtag: "en", "pt-BR", "zh-Hant". */
export const LibraryLanguage = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'Expected a language code such as "en" or "pt-BR"');

/** ISO 3166-1 alpha-2 country, case-insensitive on input (stored upper-case). */
export const LibraryCountry = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, 'Expected a two-letter country code such as "US"');

/** 0 disables periodic scans; otherwise 15 minutes .. 7 days (the scheduler runs every 15 minutes). */
export const ScanIntervalMinutes = z
  .number()
  .int()
  .refine((v) => v === 0 || (v >= 15 && v <= 10_080), 'Use 0 (never) or 15 to 10080 minutes');

/** An absolute folder path inside MEDIA_ROOTS (validated on the server: must exist and be a directory). */
export const LibraryPathInput = z.string().trim().min(1).max(4096);

/** POST /admin/libraries */
export const CreateLibraryRequest = z.object({
  name: z.string().trim().min(1).max(80),
  type: LibraryType,
  paths: z.array(LibraryPathInput).min(1).max(20),
  /** Defaults: movies → tmdb, shows → tvdb. */
  metadataProvider: MetadataProvider.optional(),
  /** Defaults to the `metadata.language` setting. */
  language: LibraryLanguage.optional(),
  /** Defaults to the `metadata.country` setting. */
  country: LibraryCountry.optional(),
  /** Default 360 (6 hours). */
  scanIntervalMinutes: ScanIntervalMinutes.optional(),
  /** Default true. */
  watchForChanges: z.boolean().optional(),
  /** Default true. */
  isEnabled: z.boolean().optional(),
});
export type CreateLibraryRequest = z.infer<typeof CreateLibraryRequest>;

/** PATCH /admin/libraries/{id} — the type of a library cannot change. Changing `paths` queues a scan. */
export const UpdateLibraryRequest = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  paths: z.array(LibraryPathInput).min(1).max(20).optional(),
  metadataProvider: MetadataProvider.optional(),
  language: LibraryLanguage.optional(),
  country: LibraryCountry.optional(),
  scanIntervalMinutes: ScanIntervalMinutes.optional(),
  watchForChanges: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});
export type UpdateLibraryRequest = z.infer<typeof UpdateLibraryRequest>;

export const LibraryParams = z.object({ id: Id });
export type LibraryParams = z.infer<typeof LibraryParams>;

/** POST /admin/libraries/{id}/scan — `full` re-probes every file. The body is optional (Fastify passes null). */
export const ScanLibraryRequest = z.object({ full: z.boolean().optional() }).nullish();
export type ScanLibraryRequest = z.infer<typeof ScanLibraryRequest>;

// ---------------------------------------------------------------------------------------------------------
// Folder browser
// ---------------------------------------------------------------------------------------------------------

/** GET /admin/fs/browse?path= — omit `path` to list the MEDIA_ROOTS themselves. */
export const FsBrowseQuery = z.object({ path: z.string().max(4096).optional() });
export type FsBrowseQuery = z.infer<typeof FsBrowseQuery>;

export const FsEntry = z.object({
  name: z.string(),
  /** Absolute path to pass back as `?path=` / into a library's `paths`. */
  path: z.string(),
  /** Always true: the browser lists folders only. */
  isDirectory: z.boolean(),
  /** Video files directly inside this folder (not recursive). */
  mediaFileCount: z.number().int(),
});
export type FsEntry = z.infer<typeof FsEntry>;

export const FsBrowseResponse = z.object({
  /** The listed folder; null when listing the roots. */
  path: z.string().nullable(),
  /** Folder above `path`; null at a root (go back to the roots list) or when listing the roots. */
  parent: z.string().nullable(),
  /** Configured MEDIA_ROOTS that exist. */
  roots: z.array(z.string()),
  entries: z.array(FsEntry),
  /** Video files directly inside `path` (0 when listing the roots). */
  mediaFileCount: z.number().int(),
});
export type FsBrowseResponse = z.infer<typeof FsBrowseResponse>;

// ---------------------------------------------------------------------------------------------------------
// Media files
// ---------------------------------------------------------------------------------------------------------

export const MediaFileMatchStatus = z.enum(['pending', 'matched', 'unmatched', 'ignored']);
export type MediaFileMatchStatus = z.infer<typeof MediaFileMatchStatus>;

/**
 * What the scanner understood from a file's path (stored as `media_files.parsed_info`).
 * `kind: 'unknown'` files could not be placed; `reason` says why. `manual` marks admin assignments, which
 * the scanner never overrides.
 */
export const ParsedMediaInfo = z.object({
  kind: z.enum(['movie', 'episode', 'unknown']).optional(),
  /** Grouping key: the title's folder (or the file path for loose movies). */
  groupKey: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  year: z.number().int().nullable().optional(),
  edition: z.string().nullable().optional(),
  part: z.number().int().nullable().optional(),
  showTitle: z.string().nullable().optional(),
  seasonNumber: z.number().int().nullable().optional(),
  /** Every episode a (multi-episode) file contains; the file links to the first one. */
  episodeNumbers: z.array(z.number().int()).optional(),
  episodeName: z.string().nullable().optional(),
  airDate: IsoDate.nullable().optional(),
  absoluteNumber: z.number().int().nullable().optional(),
  tmdbId: z.number().int().nullable().optional(),
  tvdbId: z.number().int().nullable().optional(),
  imdbId: z.string().nullable().optional(),
  resolution: z.string().nullable().optional(),
  source: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  manual: z.boolean().optional(),
});
export type ParsedMediaInfo = z.infer<typeof ParsedMediaInfo>;

export const MediaFileStatusFilter = z.enum(['all', 'unmatched', 'missing', 'ignored', 'matched', 'probe_failed']);
export type MediaFileStatusFilter = z.infer<typeof MediaFileStatusFilter>;

/** GET /admin/media-files — sorted by path. `q` filters by a case-insensitive path substring. */
export const MediaFileListQuery = PageQuery.extend({
  status: MediaFileStatusFilter.default('all'),
  libraryId: Id.optional(),
  q: z.string().trim().max(200).optional(),
});
export type MediaFileListQuery = z.infer<typeof MediaFileListQuery>;

export const AdminMediaFile = z.object({
  id: Id,
  path: z.string(),
  libraryId: Id,
  sizeBytes: z.number().int(),
  durationMs: z.number().int().nullable(),
  container: z.string().nullable(),
  videoCodec: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  hdr: HdrFormat,
  edition: z.string().nullable(),
  matchStatus: MediaFileMatchStatus,
  isMissing: z.boolean(),
  probeError: z.string().nullable(),
  titleId: Id.nullable(),
  episodeId: Id.nullable(),
  /** The linked title (null when unmatched/ignored). */
  title: z.object({ id: Id, title: z.string(), type: TitleType, year: z.number().int().nullable() }).nullable(),
  /** The linked episode (shows). */
  episode: z.object({ id: Id, seasonNumber: z.number().int(), episodeNumber: z.number().int(), name: z.string() }).nullable(),
  parsed: ParsedMediaInfo,
  addedAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminMediaFile = z.infer<typeof AdminMediaFile>;

export const MediaFilePage = page(AdminMediaFile);
export type MediaFilePage = z.infer<typeof MediaFilePage>;

export const MediaFileParams = z.object({ id: Id });
export type MediaFileParams = z.infer<typeof MediaFileParams>;

/**
 * POST /admin/media-files/{id}/assign — link a file to a movie title (no season/episode), or to a show title
 * plus `seasonNumber` + `episodeNumber` (season/episode rows are created when missing). The title must be in
 * the file's library. Manual assignments are never changed by later scans.
 */
export const AssignMediaFileRequest = z.object({
  titleId: Id,
  seasonNumber: z.number().int().min(0).max(9999).optional(),
  episodeNumber: z.number().int().min(0).max(9999).optional(),
});
export type AssignMediaFileRequest = z.infer<typeof AssignMediaFileRequest>;
