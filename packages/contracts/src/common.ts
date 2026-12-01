import { z } from 'zod';

/**
 * Common building blocks shared by every API domain.
 * Conventions:
 *  - All ids are UUID strings.
 *  - All timestamps are ISO-8601 strings (UTC).
 *  - Durations / positions are integer milliseconds.
 *  - Money is integer minor units (cents) + ISO-4217 currency code (lowercase, Stripe style).
 */

export const Id = z.string().uuid();
export type Id = z.infer<typeof Id>;

export const IsoDateTime = z.string().datetime({ offset: true });
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Standard error body returned by every non-2xx response. */
export const ApiError = z.object({
  error: z.object({
    code: z.string(), // machine readable, e.g. "unauthorized", "validation_failed", "stream_limit_reached"
    message: z.string(), // human readable
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

/** Well-known error codes. Clients switch on these. */
export const ErrorCodes = {
  validationFailed: 'validation_failed',
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  notFound: 'not_found',
  conflict: 'conflict',
  rateLimited: 'rate_limited',
  invalidCredentials: 'invalid_credentials',
  accountDisabled: 'account_disabled',
  profileRequired: 'profile_required',
  profilePinRequired: 'profile_pin_required',
  invalidPin: 'invalid_pin',
  profileLimitReached: 'profile_limit_reached',
  subscriptionRequired: 'subscription_required',
  streamLimitReached: 'stream_limit_reached',
  contentNotInPlan: 'content_not_in_plan',
  comingSoon: 'coming_soon',
  maturityRestricted: 'maturity_restricted',
  billingNotConfigured: 'billing_not_configured',
  /** Stripe (or another payment provider) request failed; retry later. */
  paymentProviderError: 'payment_provider_error',
  /**
   * HTTP 402: a charge the request depends on was declined (e.g. the prorated invoice of a plan upgrade) and
   * nothing was changed. Ask the customer to update the payment method (billing portal) and retry.
   */
  paymentRequired: 'payment_required',
  /** Stripe webhook: missing or invalid `Stripe-Signature` header — HTTP 400. */
  invalidSignature: 'invalid_signature',
  metadataNotConfigured: 'metadata_not_configured',
  /** TMDB / TVDB request failed (outage, rejected credentials); retry later or fix the key. */
  metadataProviderError: 'metadata_provider_error',
  deviceCodePending: 'authorization_pending',
  deviceCodeExpired: 'expired_token',
  slowDown: 'slow_down',
  /** Password-reset (or similar single-use) token is unknown, expired or already used. */
  invalidToken: 'invalid_token',
  /** Playback: the stream session was stopped (by the user, an admin, a timeout or another device) — HTTP 410. */
  streamEnded: 'stream_ended',
  /** Playback: every transcoder slot (`transcoding.maxConcurrent`) is busy — HTTP 503, retry later. */
  transcodeLimitReached: 'transcode_limit_reached',
  /** Playback: ffmpeg failed to produce the stream — HTTP 500. */
  transcodeFailed: 'transcode_failed',
  /** Playback: an HLS segment was not produced in time — HTTP 503, players retry. */
  segmentNotReady: 'segment_not_ready',
  /** Playback: the client can neither direct play nor use HLS for this file — HTTP 415. */
  unsupportedMedia: 'unsupported_media',
  /** Direct play: the HTTP Range is outside the file — HTTP 416. */
  rangeNotSatisfiable: 'range_not_satisfiable',
  internal: 'internal_error',
} as const;
export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/** Cursor pagination. `nextCursor` is null when there are no more pages. */
export const PageQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export type PageQuery = z.infer<typeof PageQuery>;

export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    total: z.number().int().optional(),
  });

export const OkResponse = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponse>;
