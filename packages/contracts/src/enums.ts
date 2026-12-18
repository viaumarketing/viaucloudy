import { z } from 'zod';

export const UserRole = z.enum(['owner', 'admin', 'user']);
export type UserRole = z.infer<typeof UserRole>;

/** Every client platform we ship. Used for devices, analytics and capability defaults. */
export const Platform = z.enum([
  'web',
  'ios',
  'ipados',
  'android',
  'android_tablet',
  'android_tv',
  'fire_tv',
  'apple_tv',
  'tizen',
  'webos',
]);
export type Platform = z.infer<typeof Platform>;

export const TV_PLATFORMS: readonly Platform[] = ['android_tv', 'fire_tv', 'apple_tv', 'tizen', 'webos'];

export const LibraryType = z.enum(['movies', 'shows']);
export type LibraryType = z.infer<typeof LibraryType>;

export const TitleType = z.enum(['movie', 'show']);
export type TitleType = z.infer<typeof TitleType>;

export const MetadataProvider = z.enum(['tmdb', 'tvdb']);
export type MetadataProvider = z.infer<typeof MetadataProvider>;

/** Ordered from lowest to highest. */
export const QUALITY_ORDER = ['480p', '720p', '1080p', '2160p'] as const;
export const Quality = z.enum(QUALITY_ORDER);
export type Quality = z.infer<typeof Quality>;

export const QUALITY_MAX_HEIGHT: Record<Quality, number> = {
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
  '2160p': 2160,
};

export const qualityAtMost = (a: Quality, cap: Quality): Quality =>
  QUALITY_ORDER.indexOf(a) <= QUALITY_ORDER.indexOf(cap) ? a : cap;

/**
 * Status of an account's access. Vyntrix writes only `active` and `canceled`; the others come from earlier
 * versions, which sold plans through Stripe, and are kept so old records still read.
 */
export const SubscriptionStatus = z.enum([
  'trialing',
  'active',
  'past_due',
  'canceled',
  'incomplete',
  'incomplete_expired',
  'unpaid',
  'paused',
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

/** Statuses that grant access to content. */
export const ENTITLED_STATUSES: readonly SubscriptionStatus[] = ['trialing', 'active', 'past_due'];

/** Where an account's access came from (see `SubscriptionSummary.provider`). */
export const SubscriptionProvider = z.enum(['stripe', 'manual', 'free']);
export type SubscriptionProvider = z.infer<typeof SubscriptionProvider>;

export const PlaybackMethod = z.enum(['direct_play', 'direct_stream', 'transcode']);
export type PlaybackMethod = z.infer<typeof PlaybackMethod>;

export const TitleRating = z.enum(['down', 'up', 'love']);
export type TitleRating = z.infer<typeof TitleRating>;

export const HdrFormat = z.enum(['sdr', 'hdr10', 'hdr10plus', 'dolby_vision', 'hlg']);
export type HdrFormat = z.infer<typeof HdrFormat>;
