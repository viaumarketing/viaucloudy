import type { MetadataProvider, SubscriptionSummary, TitleType } from '@viaucloudy/contracts';

/**
 * Cross-module service interfaces. Modules depend on these interfaces (via `app.services`), never on each
 * other's internals. Implementations live in the owning module and are wired in src/app.ts.
 */

/** Implemented by modules/metadata. */
export interface MetadataService {
  /** Which providers have credentials configured. */
  status(): Promise<{ tmdb: boolean; tvdb: boolean }>;
  /**
   * Identify (when not yet matched) and (re)apply metadata for a title: details, genres, credits,
   * seasons/episodes for shows, certification → maturity, artwork (downloaded into the image cache).
   * Respects `titles.is_locked` unless `force`. Never throws for "not found" — marks the title `unmatched`.
   */
  refreshTitle(titleId: string, opts?: { force?: boolean }): Promise<void>;
  /** Provider search for the admin "Fix match" dialog. */
  searchCandidates(input: {
    type: TitleType;
    query: string;
    year?: number;
    provider?: MetadataProvider;
    language?: string;
  }): Promise<MatchCandidate[]>;
  /** Apply a specific provider id to a title, then refresh it. */
  applyMatch(titleId: string, provider: MetadataProvider, providerId: number): Promise<void>;
  /** Ensure episode rows exist for a show season (used by the scanner when files appear for unknown episodes). */
  refreshShowEpisodes(titleId: string): Promise<void>;
}

export interface MatchCandidate {
  provider: MetadataProvider;
  providerId: number;
  type: TitleType;
  title: string;
  year: number | null;
  overview: string | null;
  posterUrl: string | null; // remote URL (preview only)
}

/** Implemented by modules/library. */
export interface LibraryService {
  /** Queue a scan (deduplicated per library). */
  requestScan(libraryId: string, opts?: { full?: boolean }): Promise<void>;
  /** Run a scan now and resolve when finished (used by jobs and tests). */
  scanLibrary(libraryId: string, opts?: { full?: boolean }): Promise<ScanSummary>;
  status(): ScanStatus[];
}

export interface ScanSummary {
  libraryId: string;
  filesSeen: number;
  filesAdded: number;
  filesUpdated: number;
  filesMissing: number;
  titlesAdded: number;
  errors: number;
  durationMs: number;
}

export interface ScanStatus {
  libraryId: string;
  state: 'idle' | 'queued' | 'scanning';
  progress: number | null; // 0..1
  currentPath: string | null;
  startedAt: string | null;
  lastSummary: ScanSummary | null;
}

/** Implemented by modules/playback. */
export interface PlaybackService {
  /** Active (non-ended, heartbeat within timeout) sessions, newest first. Optionally for one user. */
  activeSessions(userId?: string): Promise<ActiveSessionInfo[]>;
  /** Stop a session (kills its transcoder). */
  stopSession(sessionId: string, reason: string): Promise<void>;
  /** Stop every session of a user (sign-out everywhere, account disabled, plan downgraded ...). */
  stopUserSessions(userId: string, reason: string): Promise<void>;
}

export interface ActiveSessionInfo {
  id: string;
  userId: string;
  userEmail: string;
  profileId: string;
  profileName: string;
  deviceName: string | null;
  platform: string | null;
  titleId: string;
  titleName: string;
  episodeId: string | null;
  episodeLabel: string | null; // "S2:E5 · Episode name"
  method: 'direct_play' | 'direct_stream' | 'transcode';
  quality: string | null;
  state: string;
  positionMs: number;
  durationMs: number | null;
  ip: string | null;
  startedAt: string;
  lastHeartbeatAt: string;
  transcode: { videoCodec: string | null; audioCodec: string | null; hwAccel: string | null; speed: number | null } | null;
}

/** Implemented by modules/billing (cross-module surface; customer/admin billing routes live in the module). */
export interface BillingService {
  /** True when a Stripe secret key is configured (paid plans can be sold). */
  isStripeConfigured(): Promise<boolean>;
  /**
   * Grant (or replace) a manual, complimentary subscription — e.g. admin "create user with plan".
   * Cancels the user's other manual/free subscriptions. Refuses (409) when the user has a live Stripe
   * subscription unless `force`, which cancels it immediately at Stripe. Audit-logged when `actorUserId` is set.
   */
  grantManualSubscription(input: {
    userId: string;
    planId: string;
    currentPeriodEnd?: Date | null;
    note?: string | null;
    actorUserId?: string | null;
    force?: boolean;
    ip?: string;
  }): Promise<SubscriptionSummary>;
  /**
   * End every current subscription of a user now (manual/free revoked, Stripe canceled immediately) — e.g.
   * before deleting an account so Stripe stops billing. Returns how many subscriptions were ended.
   */
  revokeSubscriptions(userId: string, opts?: { actorUserId?: string | null; ip?: string }): Promise<number>;
  /**
   * Copies an account's new email address to its Stripe customer (receipts, invoices, Billing Portal). No-op
   * without Stripe keys or when the account has no Stripe customer yet. Never throws: a failure is logged and
   * audit-logged (`billing.customer_email_sync_failed`), the email change itself stands.
   */
  syncCustomerEmail(userId: string, email: string): Promise<void>;
}
