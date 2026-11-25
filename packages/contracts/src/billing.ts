import { z } from 'zod';
import { IsoDateTime } from './common';
import { BillingInterval, Quality, SubscriptionProvider, SubscriptionStatus } from './enums';

/**
 * Contracts for the `billing` domain. Owned by apps/server/src/modules/billing. See docs/API.md.
 * `Plan` and `SubscriptionSummary` are also used by auth (/auth/me) and admin.
 */

/** A sellable package as shown on the pricing page. */
export const Plan = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: z.number().int(),
  currency: z.string(),
  interval: BillingInterval,
  trialDays: z.number().int(),
  maxStreams: z.number().int(),
  maxProfiles: z.number().int(),
  maxQuality: Quality,
  downloadsEnabled: z.boolean(),
  maxDownloadDevices: z.number().int(),
  features: z.array(z.string()),
  isFeatured: z.boolean(),
  /** Names of included libraries when the plan is restricted; null = all libraries. */
  libraryNames: z.array(z.string()).nullable(),
});
export type Plan = z.infer<typeof Plan>;

export const SubscriptionSummary = z.object({
  id: z.string().uuid(),
  plan: Plan,
  provider: SubscriptionProvider,
  status: SubscriptionStatus,
  currentPeriodEnd: IsoDateTime.nullable(),
  cancelAtPeriodEnd: z.boolean(),
  trialEnd: IsoDateTime.nullable(),
});
export type SubscriptionSummary = z.infer<typeof SubscriptionSummary>;
