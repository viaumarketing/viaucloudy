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
  maturityRestricted: 'maturity_restricted',
  billingNotConfigured: 'billing_not_configured',
  metadataNotConfigured: 'metadata_not_configured',
  deviceCodePending: 'authorization_pending',
  deviceCodeExpired: 'expired_token',
  slowDown: 'slow_down',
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
