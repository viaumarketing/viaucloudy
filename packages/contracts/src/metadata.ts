import { z } from 'zod';
import { Id, OkResponse } from './common';
import { MetadataProvider, TitleType } from './enums';

/**
 * Contracts for the `metadata` domain. Owned by apps/server/src/modules/metadata. See docs/API.md.
 *
 *  - GET  /images/{key}?w=&format=                 public artwork (resized + disk-cached on the server)
 *  - GET  /admin/metadata/status                   provider credential test (admin)
 *  - GET  /admin/titles/{id}/match-candidates      "Fix match" search (admin)
 *  - POST /admin/titles/{id}/match                 apply a provider id (admin)
 *  - POST /admin/titles/{id}/refresh               refresh one title (admin)
 *  - POST /admin/metadata/refresh-all              queue a refresh of every title (admin)
 */

// ---- images -----------------------------------------------------------------------------------------

/**
 * Widths served by GET /images/{key}. Any requested width is snapped UP to the nearest step (and the server
 * never upscales beyond the original). Same list as `IMAGE_WIDTHS` in @viaucloudy/api-client.
 */
export const SERVED_IMAGE_WIDTHS = [92, 154, 185, 342, 500, 780, 1280, 1920, 3840] as const;
export type ServedImageWidth = (typeof SERVED_IMAGE_WIDTHS)[number];

export const snapToServedImageWidth = (w: number): ServedImageWidth =>
  SERVED_IMAGE_WIDTHS.find((s) => s >= w) ?? SERVED_IMAGE_WIDTHS[SERVED_IMAGE_WIDTHS.length - 1]!;

/**
 * Opaque artwork key: `<source>_<40 hex>` (e.g. `tmdb_3f…`, `tvdb_9a…`) — a server-keyed hash, so keys cannot be
 * derived from public provider paths. The strict pattern is what makes the key safe to map onto a file path on
 * the server (no traversal possible).
 */
export const IMAGE_KEY_PATTERN = /^[a-z][a-z0-9]{1,15}_[a-f0-9]{40}$/;
export const ImageKey = z.string().regex(IMAGE_KEY_PATTERN, 'Invalid image key');
export type ImageKey = z.infer<typeof ImageKey>;

export const ImageFormat = z.enum(['webp', 'jpeg']);
export type ImageFormat = z.infer<typeof ImageFormat>;

export const ImageParams = z.object({ key: ImageKey });
export type ImageParams = z.infer<typeof ImageParams>;

/** `w` omitted → the original file (re-encoded only when `format` is given). */
export const ImageQuery = z.object({
  w: z.coerce.number().int().min(1).max(10_000).optional(),
  format: ImageFormat.optional(),
});
export type ImageQuery = z.infer<typeof ImageQuery>;

// ---- admin: provider status ---------------------------------------------------------------------------

export const MetadataProviderStatus = z.object({
  /** Credentials are present (settings or env). */
  configured: z.boolean(),
  /** A live test call to the provider succeeded. */
  ok: z.boolean(),
  /** Human readable reason when `ok` is false and the provider is configured. */
  error: z.string().optional(),
});
export type MetadataProviderStatus = z.infer<typeof MetadataProviderStatus>;

export const MetadataStatusResponse = z.object({
  tmdb: MetadataProviderStatus,
  tvdb: MetadataProviderStatus,
});
export type MetadataStatusResponse = z.infer<typeof MetadataStatusResponse>;

// ---- admin: matching ------------------------------------------------------------------------------------

export const MetadataTitleParams = z.object({ id: Id });
export type MetadataTitleParams = z.infer<typeof MetadataTitleParams>;

/** A search hit from TMDB / TVDB for the "Fix match" dialog. */
export const MatchCandidate = z.object({
  provider: MetadataProvider,
  providerId: z.number().int(),
  type: TitleType,
  title: z.string(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  /** Remote preview URL (provider CDN) — not cached locally. */
  posterUrl: z.string().nullable(),
});
export type MatchCandidate = z.infer<typeof MatchCandidate>;

export const MatchCandidateList = z.array(MatchCandidate);
export type MatchCandidateList = z.infer<typeof MatchCandidateList>;

/** Defaults: `q` = the title's current name, `year` = its year, `provider` = the library's strategy. */
export const MatchCandidatesQuery = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  year: z.coerce.number().int().min(1870).max(2100).optional(),
  provider: MetadataProvider.optional(),
});
export type MatchCandidatesQuery = z.infer<typeof MatchCandidatesQuery>;

/** Pins the title to this provider id (the title becomes locked) and refreshes it from scratch. */
export const ApplyMatchRequest = z.object({
  provider: MetadataProvider,
  providerId: z.number().int().positive(),
});
export type ApplyMatchRequest = z.infer<typeof ApplyMatchRequest>;

/** `force` overwrites fields even when the title is locked (it is never re-identified). */
export const RefreshTitleRequest = z.object({
  force: z.boolean().optional(),
});
export type RefreshTitleRequest = z.infer<typeof RefreshTitleRequest>;

export const RefreshAllMetadataRequest = z.object({
  force: z.boolean().optional(),
  /** Only titles of this library. */
  libraryId: Id.optional(),
});
export type RefreshAllMetadataRequest = z.infer<typeof RefreshAllMetadataRequest>;

export const RefreshAllMetadataResponse = OkResponse.extend({
  /** Number of titles queued for refresh. */
  queued: z.number().int(),
});
export type RefreshAllMetadataResponse = z.infer<typeof RefreshAllMetadataResponse>;
