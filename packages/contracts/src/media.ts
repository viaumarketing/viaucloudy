import { z } from 'zod';
import { IsoDate, IsoDateTime } from './common';
import { TitleType } from './enums';

/**
 * Images are always referenced by an opaque `key`. Build a URL with
 *   GET /api/v1/images/:key?w=<width>&format=webp|jpeg
 * (api-client exposes `imageUrl(key, width)`). Keys are null when no artwork exists.
 */
export const ImageSet = z.object({
  poster: z.string().nullable(), // 2:3 portrait
  backdrop: z.string().nullable(), // 16:9 background, no text
  thumb: z.string().nullable(), // 16:9 landscape card (may contain title text)
  logo: z.string().nullable(), // transparent title logo (clearlogo)
});
export type ImageSet = z.infer<typeof ImageSet>;

/** Per-profile state attached to titles in lists. */
export const TitleUserState = z.object({
  inMyList: z.boolean(),
  rating: z.enum(['down', 'up', 'love']).nullable(),
  /** 0..1 progress of the movie or of the current "next up" episode. Null if never started. */
  progress: z.number().min(0).max(1).nullable(),
});
export type TitleUserState = z.infer<typeof TitleUserState>;

/**
 * Released on a date set by the operator: the title itself (`seasonNumber` null — not playable before then), or the
 * next season of a show that is already playable (`seasonNumber` of that season).
 */
export const ComingSoon = z.object({
  availableFrom: IsoDateTime,
  seasonNumber: z.number().int().nullable(),
});
export type ComingSoon = z.infer<typeof ComingSoon>;

/** Compact title used in every row / grid. */
export const TitleCard = z.object({
  id: z.string().uuid(),
  type: TitleType,
  title: z.string(),
  year: z.number().int().nullable(),
  maturityLevel: z.number().int(),
  contentRating: z.string().nullable(),
  runtimeMinutes: z.number().int().nullable(), // movies
  seasonCount: z.number().int().nullable(), // shows
  genres: z.array(z.string()),
  images: ImageSet,
  /** Short label such as "New Episodes", "Recently Added", "Leaving Soon". */
  badge: z.string().nullable(),
  addedAt: IsoDateTime,
  userState: TitleUserState.optional(),
  /** Set while the title (or its next season) is "coming soon"; null / absent otherwise. */
  comingSoon: ComingSoon.nullable().optional(),
});
export type TitleCard = z.infer<typeof TitleCard>;

export const Genre = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
});
export type Genre = z.infer<typeof Genre>;

export const CreditPerson = z.object({
  id: z.string().uuid(),
  name: z.string(),
  role: z.enum(['cast', 'director', 'creator', 'writer', 'producer']),
  character: z.string().nullable(),
  profileImage: z.string().nullable(),
});
export type CreditPerson = z.infer<typeof CreditPerson>;

export const SeasonSummary = z.object({
  id: z.string().uuid(),
  seasonNumber: z.number().int(),
  name: z.string(),
  episodeCount: z.number().int(),
  airDate: IsoDate.nullable(),
  poster: z.string().nullable(),
  /** Future release date of the season (its episodes are not playable before it); null / absent when released. */
  availableFrom: IsoDateTime.nullable().optional(),
});
export type SeasonSummary = z.infer<typeof SeasonSummary>;

export const Episode = z.object({
  id: z.string().uuid(),
  titleId: z.string().uuid(),
  seasonNumber: z.number().int(),
  episodeNumber: z.number().int(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: IsoDate.nullable(),
  runtimeMinutes: z.number().int().nullable(),
  still: z.string().nullable(),
  available: z.boolean(), // false when metadata exists but no playable file, or before its release date
  /** Future release date of the episode's season or show ("coming soon"); null / absent when released. */
  availableFrom: IsoDateTime.nullable().optional(),
  progress: z.number().min(0).max(1).nullable(),
  positionMs: z.number().int().nullable(),
  completed: z.boolean(),
  /**
   * Watched to the end at some point, also while being watched again (`completed` is only the current viewing).
   * Absent from servers older than this field: use `completed` then.
   */
  watched: z.boolean().optional(),
});
export type Episode = z.infer<typeof Episode>;
