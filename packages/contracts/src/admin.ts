import { z } from 'zod';
import { EmailAddress, EntitlementsSummary, NewPassword } from './auth';
import { Id, IsoDate, IsoDateTime, page } from './common';
import { HdrFormat, MetadataProvider, PlaybackMethod, SubscriptionProvider, SubscriptionStatus, TitleType, UserRole } from './enums';
import { MaturityLevel } from './maturity';
import { ImageSet } from './media';

/**
 * Contracts for the `admin` domain (role admin/owner). Owned by apps/server/src/modules/admin. See docs/API.md,
 * section "admin". Plans + subscription grants live in billing.ts, libraries/media files in library.ts and
 * metadata matching in metadata.ts (those routes belong to the billing / library / metadata modules).
 */

/**
 * Admin list endpoints: `?cursor=&limit=` (default 50, max 100). Cursors are opaque and bound to the listing.
 * They carry the last row's sort keys (e.g. a title's sort title, which may be long non-ASCII text), hence the
 * generous length limit.
 */
const AdminCursor = z.string().min(1).max(6000).optional();
const AdminLimit = z.coerce.number().int().min(1).max(100).default(50);
/** Boolean query flags travel as strings. */
const QueryFlag = z.enum(['true', 'false']);

export const AdminIdParams = z.object({ id: Id });
export type AdminIdParams = z.infer<typeof AdminIdParams>;

// ---------------------------------------------------------------------------------------------------------
// Dashboard stats — GET /admin/stats
// ---------------------------------------------------------------------------------------------------------

const Count = z.number().int().min(0);

export const AdminTopTitle = z.object({
  titleId: Id,
  title: z.string(),
  type: TitleType,
  poster: z.string().nullable(),
  /** `watch_history` rows in the last 7 days (all profiles). */
  plays: Count,
  /** Distinct profiles that watched it in the last 7 days. */
  viewers: Count,
});
export type AdminTopTitle = z.infer<typeof AdminTopTitle>;

export const AdminStats = z.object({
  users: z.object({ total: Count, newLast30d: Count, disabled: Count }),
  subscriptions: z.object({
    /** Entitled subscriptions by status (expired manual grants excluded). */
    active: Count,
    trialing: Count,
    pastDue: Count,
    canceledLast30d: Count,
    /** Entitled subscriptions per plan (every active plan, plus inactive plans that still have subscribers). */
    byPlan: z.array(z.object({ planId: Id, name: z.string(), count: Count })),
  }),
  revenue: z.object({
    /**
     * Monthly recurring revenue in minor units: paying (active / past_due) Stripe subscriptions at their plan
     * price, yearly plans divided by 12. Trials and complimentary grants are excluded; only plans priced in
     * `currency` (the `billing.currency` setting) are summed.
     */
    mrrCents: Count,
    currency: z.string(),
  }),
  library: z.object({
    movies: Count,
    shows: Count,
    /** Episodes with at least one present media file. */
    episodes: Count,
    /** Present (not missing, not ignored) media files. */
    files: Count,
    totalSizeBytes: Count,
    /** Present media files the scanner could not place. */
    unmatched: Count,
    /** Titles whose metadata lookup found no match. */
    unmatchedTitles: Count,
    missingFiles: Count,
  }),
  streams: z.object({ active: Count, transcoding: Count }),
  plays: z.object({ last24h: Count, last7d: Count }),
  /** Most played titles of the last 7 days (max 10). */
  topTitles: z.array(AdminTopTitle),
});
export type AdminStats = z.infer<typeof AdminStats>;

// ---------------------------------------------------------------------------------------------------------
// Users — /admin/users
// ---------------------------------------------------------------------------------------------------------

/** The user's current (most recent non-terminal) subscription. */
export const AdminUserSubscription = z.object({
  id: Id,
  planId: Id,
  planName: z.string(),
  status: SubscriptionStatus,
  provider: SubscriptionProvider,
  currentPeriodEnd: IsoDateTime.nullable(),
  cancelAtPeriodEnd: z.boolean(),
});
export type AdminUserSubscription = z.infer<typeof AdminUserSubscription>;

export const AdminUser = z.object({
  id: Id,
  email: z.string(),
  displayName: z.string().nullable(),
  role: UserRole,
  createdAt: IsoDateTime,
  lastLoginAt: IsoDateTime.nullable(),
  disabled: z.boolean(),
  disabledAt: IsoDateTime.nullable(),
  subscription: AdminUserSubscription.nullable(),
  profileCount: Count,
  /** Signed-in devices (not revoked, with a live session). */
  deviceCount: Count,
});
export type AdminUser = z.infer<typeof AdminUser>;

/** GET /admin/users — newest first. `q` matches email / display name (case-insensitive substring). */
export const AdminUserListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  role: UserRole.optional(),
  disabled: QueryFlag.optional(),
  cursor: AdminCursor,
  limit: AdminLimit,
});
export type AdminUserListQuery = z.input<typeof AdminUserListQuery>;

/** `total` = number of users matching the filters (all pages). */
export const AdminUserPage = page(AdminUser);
export type AdminUserPage = z.infer<typeof AdminUserPage>;

export const AdminUserProfile = z.object({
  id: Id,
  name: z.string(),
  avatar: z.string(),
  avatarUrl: z.string(),
  isKids: z.boolean(),
  maturityLevel: z.number().int(),
  hasPin: z.boolean(),
  language: z.string(),
  createdAt: IsoDateTime,
});
export type AdminUserProfile = z.infer<typeof AdminUserProfile>;

export const AdminUserDevice = z.object({
  id: Id,
  name: z.string(),
  /** Platform as reported by the client (see `Platform`). */
  platform: z.string(),
  appVersion: z.string().nullable(),
  lastSeenAt: IsoDateTime,
  lastIp: z.string().nullable(),
  revokedAt: IsoDateTime.nullable(),
  /** Unrevoked, unexpired sign-in sessions on this device. */
  liveSessions: Count,
  createdAt: IsoDateTime,
});
export type AdminUserDevice = z.infer<typeof AdminUserDevice>;

/** One row of the subscription history (newest first). */
export const AdminSubscriptionRecord = z.object({
  id: Id,
  planId: Id,
  planName: z.string(),
  provider: SubscriptionProvider,
  status: SubscriptionStatus,
  stripeSubscriptionId: z.string().nullable(),
  currentPeriodStart: IsoDateTime.nullable(),
  currentPeriodEnd: IsoDateTime.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  canceledAt: IsoDateTime.nullable(),
  trialEnd: IsoDateTime.nullable(),
  note: z.string().nullable(),
  grantedBy: z.object({ id: Id, email: z.string() }).nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminSubscriptionRecord = z.infer<typeof AdminSubscriptionRecord>;

/** A `watch_history` entry of one of the user's profiles. */
export const AdminActivityItem = z.object({
  id: Id,
  profileId: Id,
  profileName: z.string(),
  titleId: Id,
  title: z.string(),
  type: TitleType,
  episodeId: Id.nullable(),
  /** "S1:E3 · Name" for episodes. */
  episodeLabel: z.string().nullable(),
  watchedMs: Count,
  watchedAt: IsoDateTime,
});
export type AdminActivityItem = z.infer<typeof AdminActivityItem>;

/** A live playback session ("Now playing"). Mirrors the playback module's ActiveSessionInfo. */
export const AdminActiveSession = z.object({
  id: Id,
  userId: Id,
  userEmail: z.string(),
  profileId: Id,
  profileName: z.string(),
  deviceName: z.string().nullable(),
  platform: z.string().nullable(),
  titleId: Id,
  titleName: z.string(),
  episodeId: Id.nullable(),
  episodeLabel: z.string().nullable(),
  method: PlaybackMethod,
  quality: z.string().nullable(),
  state: z.string(),
  positionMs: z.number().int(),
  durationMs: z.number().int().nullable(),
  ip: z.string().nullable(),
  startedAt: IsoDateTime,
  lastHeartbeatAt: IsoDateTime,
  transcode: z
    .object({
      videoCodec: z.string().nullable(),
      audioCodec: z.string().nullable(),
      hwAccel: z.string().nullable(),
      speed: z.number().nullable(),
    })
    .nullable(),
});
export type AdminActiveSession = z.infer<typeof AdminActiveSession>;

/** GET /admin/sessions */
export const AdminActiveSessionList = z.array(AdminActiveSession);
export type AdminActiveSessionList = z.infer<typeof AdminActiveSessionList>;

/** GET /admin/users/{id} */
export const AdminUserDetail = AdminUser.extend({
  country: z.string().nullable(),
  emailVerifiedAt: IsoDateTime.nullable(),
  stripeCustomerId: z.string().nullable(),
  updatedAt: IsoDateTime,
  /** What the account may do right now (staff are always entitled). */
  entitlements: EntitlementsSummary,
  profiles: z.array(AdminUserProfile),
  /** Every device ever signed in (revoked ones included), most recently seen first. */
  devices: z.array(AdminUserDevice),
  subscriptions: z.array(AdminSubscriptionRecord),
  /** Last 20 viewing history entries across all profiles. */
  recentActivity: z.array(AdminActivityItem),
  activeSessions: z.array(AdminActiveSession),
});
export type AdminUserDetail = z.infer<typeof AdminUserDetail>;

/** Roles an admin request may assign. There is exactly one owner (the first account); ownership is not transferable. */
export const AdminAssignableRole = z.enum(['admin', 'user']);
export type AdminAssignableRole = z.infer<typeof AdminAssignableRole>;

/**
 * POST /admin/users. Only the owner may create admins. `planId` grants a manual (complimentary) subscription.
 * A default profile is created like on registration. 409 `conflict` on duplicate email.
 */
export const AdminCreateUserRequest = z.object({
  email: EmailAddress,
  password: NewPassword,
  displayName: z.string().trim().min(1).max(60).optional(),
  role: AdminAssignableRole.default('user'),
  planId: Id.optional(),
});
export type AdminCreateUserRequest = z.infer<typeof AdminCreateUserRequest>;
export type AdminCreateUserInput = z.input<typeof AdminCreateUserRequest>;

/**
 * PATCH /admin/users/{id}. Rules: only the owner may grant/revoke admin and modify other admins; the owner's
 * role can never change and the owner cannot be disabled; nobody can disable themselves. Disabling signs the
 * user out everywhere and stops their streams.
 */
export const AdminUpdateUserRequest = z.object({
  role: AdminAssignableRole.optional(),
  disabled: z.boolean().optional(),
  displayName: z.string().trim().min(1).max(60).nullable().optional(),
});
export type AdminUpdateUserRequest = z.infer<typeof AdminUpdateUserRequest>;

// ---------------------------------------------------------------------------------------------------------
// Titles & episodes — /admin/titles, /admin/episodes
// ---------------------------------------------------------------------------------------------------------

export const AdminTitleMetadataStatus = z.enum(['pending', 'matched', 'unmatched', 'failed', 'locked']);
export type AdminTitleMetadataStatus = z.infer<typeof AdminTitleMetadataStatus>;

/** `locked` matches titles locked by an admin (`isLocked`) as well as metadata status `locked`. */
export const AdminTitleStatusFilter = AdminTitleMetadataStatus;
export type AdminTitleStatusFilter = z.infer<typeof AdminTitleStatusFilter>;

/** `title` A→Z by sort title (default), `added` newest first, `updated` most recently changed first. */
export const AdminTitleSort = z.enum(['title', 'added', 'updated']);
export type AdminTitleSort = z.infer<typeof AdminTitleSort>;

/**
 * GET /admin/titles — `q` matches title / original title (case-insensitive substring), or a provider id
 * (digits → TMDB / TVDB id, `tt…` → IMDb id).
 */
export const AdminTitleListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  type: TitleType.optional(),
  libraryId: Id.optional(),
  status: AdminTitleStatusFilter.optional(),
  hidden: QueryFlag.optional(),
  sort: AdminTitleSort.default('title'),
  cursor: AdminCursor,
  limit: AdminLimit,
});
export type AdminTitleListQuery = z.input<typeof AdminTitleListQuery>;

export const AdminTitle = z.object({
  id: Id,
  libraryId: Id,
  libraryName: z.string(),
  type: TitleType,
  title: z.string(),
  originalTitle: z.string().nullable(),
  year: z.number().int().nullable(),
  contentRating: z.string().nullable(),
  maturityLevel: z.number().int(),
  metadataStatus: AdminTitleMetadataStatus,
  metadataProvider: MetadataProvider.nullable(),
  metadataUpdatedAt: IsoDateTime.nullable(),
  tmdbId: z.number().int().nullable(),
  tvdbId: z.number().int().nullable(),
  imdbId: z.string().nullable(),
  isLocked: z.boolean(),
  isHidden: z.boolean(),
  /** Release date ("Coming soon" before it); null = available. */
  availableFrom: IsoDateTime.nullable(),
  images: ImageSet,
  /** Present media files (movie files, or the files of every episode of a show). */
  fileCount: Count,
  missingFileCount: Count,
  /** Shows: seasons / episodes known from metadata (0 for movies). */
  seasonCount: Count,
  episodeCount: Count,
  addedAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminTitle = z.infer<typeof AdminTitle>;

export const AdminTitlePage = page(AdminTitle);
export type AdminTitlePage = z.infer<typeof AdminTitlePage>;

export const AdminEpisode = z.object({
  id: Id,
  titleId: Id,
  seasonId: Id,
  seasonNumber: z.number().int(),
  episodeNumber: z.number().int(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: IsoDate.nullable(),
  runtimeMinutes: z.number().int().nullable(),
  still: z.string().nullable(),
  introStartMs: z.number().int().nullable(),
  introEndMs: z.number().int().nullable(),
  creditsStartMs: z.number().int().nullable(),
  /** Where the markers came from: typed in (`manual`), named chapters, or audio shared with other episodes. */
  markersSource: z.enum(['manual', 'chapters', 'fingerprint']).nullable(),
  /** Longest present media file of the episode (null when unknown / no file). */
  durationMs: z.number().int().nullable(),
  fileCount: Count,
});
export type AdminEpisode = z.infer<typeof AdminEpisode>;

/** POST /admin/titles/{id}/markers/detect: detected markers cleared and queued for detection again. */
export const AdminDetectMarkersResponse = z.object({ queued: Count });
export type AdminDetectMarkersResponse = z.infer<typeof AdminDetectMarkersResponse>;

export const AdminSeason = z.object({
  id: Id,
  seasonNumber: z.number().int(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: IsoDate.nullable(),
  poster: z.string().nullable(),
  /** Release date of the season ("Coming soon" before it); null = available with the show. */
  availableFrom: IsoDateTime.nullable(),
  /** Hidden from viewers by an admin (the season and its episodes do not exist for them). */
  isHidden: z.boolean(),
  episodeCount: Count,
  /** Episodes with at least one present file. */
  availableEpisodeCount: Count,
  episodes: z.array(AdminEpisode),
});
export type AdminSeason = z.infer<typeof AdminSeason>;

export const AdminTitleMediaFile = z.object({
  id: Id,
  path: z.string(),
  episodeId: Id.nullable(),
  seasonNumber: z.number().int().nullable(),
  episodeNumber: z.number().int().nullable(),
  sizeBytes: Count,
  durationMs: z.number().int().nullable(),
  container: z.string().nullable(),
  videoCodec: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  hdr: HdrFormat,
  edition: z.string().nullable(),
  matchStatus: z.enum(['pending', 'matched', 'unmatched', 'ignored']),
  isMissing: z.boolean(),
  addedAt: IsoDateTime,
});
export type AdminTitleMediaFile = z.infer<typeof AdminTitleMediaFile>;

/** GET /admin/titles/{id} (also returned by PATCH). */
export const AdminTitleDetail = AdminTitle.extend({
  sortTitle: z.string(),
  overview: z.string().nullable(),
  tagline: z.string().nullable(),
  releaseDate: IsoDate.nullable(),
  endDate: IsoDate.nullable(),
  status: z.string().nullable(),
  runtimeMinutes: z.number().int().nullable(),
  originalLanguage: z.string().nullable(),
  countries: z.array(z.string()),
  studios: z.array(z.string()),
  popularity: z.number(),
  voteAverage: z.number().nullable(),
  voteCount: z.number().int().nullable(),
  trailerYoutubeKey: z.string().nullable(),
  folderPath: z.string().nullable(),
  genres: z.array(z.string()),
  collections: z.array(z.object({ id: Id, name: z.string() })),
  seasons: z.array(AdminSeason),
  mediaFiles: z.array(AdminTitleMediaFile),
});
export type AdminTitleDetail = z.infer<typeof AdminTitleDetail>;

/**
 * PATCH /admin/titles/{id}. Any metadata edit locks the title (`isLocked: true`, so automatic refreshes only
 * fill empty fields) unless the request sets `isLocked: false`. Changing `contentRating` recomputes
 * `maturityLevel` from the certification unless `maturityLevel` is given too. `genres` replaces the title's
 * genres (by name; unknown genres are created). Toggling `isHidden` alone does not lock.
 */
export const AdminUpdateTitleRequest = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  originalTitle: z.string().trim().max(300).nullable().optional(),
  overview: z.string().trim().max(10_000).nullable().optional(),
  tagline: z.string().trim().max(500).nullable().optional(),
  year: z.number().int().min(1870).max(2200).nullable().optional(),
  /** Raw certification ("PG-13", "TV-MA", "12A"); empty string or null clears it. */
  contentRating: z.string().trim().max(20).nullable().optional(),
  maturityLevel: MaturityLevel.optional(),
  isLocked: z.boolean().optional(),
  isHidden: z.boolean().optional(),
  genres: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  /** Release date (ISO date-time); before it the title is "Coming soon". Null releases it now. Does not lock. */
  availableFrom: IsoDateTime.nullable().optional(),
});
export type AdminUpdateTitleRequest = z.infer<typeof AdminUpdateTitleRequest>;

/**
 * PATCH /admin/seasons/{id}: release date of a season (null = available with the show) and/or hide it from viewers.
 * At least one field.
 */
export const AdminUpdateSeasonRequest = z
  .object({
    availableFrom: IsoDateTime.nullable().optional(),
    isHidden: z.boolean().optional(),
  })
  .refine((b) => b.availableFrom !== undefined || b.isHidden !== undefined, { message: 'Nothing to change' });
export type AdminUpdateSeasonRequest = z.infer<typeof AdminUpdateSeasonRequest>;

/**
 * PATCH /admin/episodes/{id}. Markers are milliseconds (null clears): intro start/end must be set together with
 * start < end, the intro must end before the credits start, and every marker must lie within the episode's
 * duration when it is known. Editing `name`/`overview` locks the show (see AdminUpdateTitleRequest).
 */
export const AdminUpdateEpisodeRequest = z.object({
  name: z.string().trim().min(1).max(300).optional(),
  overview: z.string().trim().max(10_000).nullable().optional(),
  introStartMs: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
  introEndMs: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
  creditsStartMs: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
});
export type AdminUpdateEpisodeRequest = z.infer<typeof AdminUpdateEpisodeRequest>;

// ---------------------------------------------------------------------------------------------------------
// Collections — /admin/collections
// ---------------------------------------------------------------------------------------------------------

export const AdminCollectionKind = z.enum(['manual', 'tmdb']);
export type AdminCollectionKind = z.infer<typeof AdminCollectionKind>;

export const AdminCollection = z.object({
  id: Id,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  kind: AdminCollectionKind,
  showOnHome: z.boolean(),
  sortOrder: z.number().int(),
  titleCount: Count,
  poster: z.string().nullable(),
  backdrop: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminCollection = z.infer<typeof AdminCollection>;

/** GET /admin/collections?kind= — ordered by sortOrder, then name. */
export const AdminCollectionListQuery = z.object({ kind: AdminCollectionKind.optional() });
export type AdminCollectionListQuery = z.infer<typeof AdminCollectionListQuery>;

export const AdminCollectionList = z.array(AdminCollection);
export type AdminCollectionList = z.infer<typeof AdminCollectionList>;

export const AdminCollectionTitle = z.object({
  id: Id,
  type: TitleType,
  title: z.string(),
  year: z.number().int().nullable(),
  poster: z.string().nullable(),
  isHidden: z.boolean(),
});
export type AdminCollectionTitle = z.infer<typeof AdminCollectionTitle>;

/** GET/POST/PATCH /admin/collections/{id} — titles in collection order. */
export const AdminCollectionDetail = AdminCollection.extend({
  titleIds: z.array(Id),
  titles: z.array(AdminCollectionTitle),
});
export type AdminCollectionDetail = z.infer<typeof AdminCollectionDetail>;

const collectionFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).nullable(),
  /** Featured collections become home-page rows (ordered by sortOrder). */
  showOnHome: z.boolean(),
  sortOrder: z.number().int().min(-100_000).max(100_000),
  /** Ordered; duplicates are ignored. Every id must be an existing title (400 otherwise). */
  titleIds: z.array(Id).max(500),
};

/** POST /admin/collections — the slug is derived from the name (made unique with a numeric suffix). */
export const AdminCreateCollectionRequest = z.object({
  ...collectionFields,
  description: collectionFields.description.default(null),
  showOnHome: collectionFields.showOnHome.default(false),
  sortOrder: collectionFields.sortOrder.default(0),
  titleIds: collectionFields.titleIds.default([]),
});
export type AdminCreateCollectionRequest = z.infer<typeof AdminCreateCollectionRequest>;
export type AdminCreateCollectionInput = z.input<typeof AdminCreateCollectionRequest>;

/** PATCH /admin/collections/{id} — `titleIds` replaces the items; renaming regenerates the slug. */
export const AdminUpdateCollectionRequest = z.object(collectionFields).partial();
export type AdminUpdateCollectionRequest = z.infer<typeof AdminUpdateCollectionRequest>;

// ---------------------------------------------------------------------------------------------------------
// Settings — /admin/settings
// ---------------------------------------------------------------------------------------------------------

/** Value shown instead of a secret that is set. Sending it back in PATCH leaves the secret unchanged. */
export const SETTINGS_SECRET_MASK = '••••••';

export const AdminSettingField = z.object({
  key: z.string(),
  /** Secrets are masked; changing them requires the owner role. */
  secret: z.boolean(),
  /** Exposed to everyone via GET /system/info. */
  public: z.boolean(),
  /** Environment variable that overrides the stored value (null = none). */
  envVar: z.string().nullable(),
  envOverridden: z.boolean(),
  /** Default value (secrets: always ''). */
  default: z.unknown(),
});
export type AdminSettingField = z.infer<typeof AdminSettingField>;

/** GET /admin/settings (also returned by PATCH). Values are the effective values (env overrides applied). */
export const AdminSettings = z.object({
  values: z.record(z.string(), z.unknown()),
  envOverridden: z.array(z.string()),
  /** Secret keys that currently have a (non-empty) value. */
  secretsSet: z.array(z.string()),
  fields: z.array(AdminSettingField),
});
export type AdminSettings = z.infer<typeof AdminSettings>;

/**
 * PATCH /admin/settings — partial `{ key: value }`. Unknown keys / invalid values → 400 (nothing is saved);
 * changing an env-overridden key → 409; changing a secret as a non-owner → 403. For secrets the mask value is
 * ignored and an empty string clears the secret.
 */
export const AdminUpdateSettingsRequest = z.record(z.string(), z.unknown());
export type AdminUpdateSettingsRequest = z.infer<typeof AdminUpdateSettingsRequest>;

// ---------------------------------------------------------------------------------------------------------
// Audit log — GET /admin/audit
// ---------------------------------------------------------------------------------------------------------

/**
 * Newest first. `action` matches exactly or as a dotted prefix (`admin.user` matches `admin.user.update`).
 */
export const AdminAuditQuery = z.object({
  action: z.string().trim().min(1).max(100).optional(),
  actorId: Id.optional(),
  targetType: z.string().trim().min(1).max(50).optional(),
  targetId: z.string().trim().min(1).max(200).optional(),
  cursor: AdminCursor,
  limit: AdminLimit,
});
export type AdminAuditQuery = z.input<typeof AdminAuditQuery>;

export const AdminAuditEntry = z.object({
  id: Id,
  action: z.string(),
  /** null for system actions or when the actor account was deleted. */
  actor: z.object({ id: Id, email: z.string(), displayName: z.string().nullable() }).nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  ip: z.string().nullable(),
  meta: z.record(z.string(), z.unknown()).nullable(),
  createdAt: IsoDateTime,
});
export type AdminAuditEntry = z.infer<typeof AdminAuditEntry>;

export const AdminAuditPage = page(AdminAuditEntry);
export type AdminAuditPage = z.infer<typeof AdminAuditPage>;

// ---------------------------------------------------------------------------------------------------------
// Background jobs — GET /admin/jobs
// ---------------------------------------------------------------------------------------------------------

/** One pg-boss queue. Empty list when the server runs jobs in-process (JOBS_ENABLED=false). */
export const AdminJobQueue = z.object({
  name: z.string(),
  /** Waiting to run (created or scheduled for retry), including deferred jobs. */
  queued: Count,
  active: Count,
  /** Failed jobs still retained by pg-boss. */
  failed: Count,
  /** Completed jobs still retained by pg-boss. */
  completed: Count,
  lastCompletedAt: IsoDateTime.nullable(),
});
export type AdminJobQueue = z.infer<typeof AdminJobQueue>;

export const AdminJobQueueList = z.array(AdminJobQueue);
export type AdminJobQueueList = z.infer<typeof AdminJobQueueList>;
