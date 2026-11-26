import { z } from 'zod';
import { Id, IsoDateTime } from './common';
import { BillingInterval, Quality, SubscriptionProvider, SubscriptionStatus } from './enums';

/**
 * Contracts for the `billing` domain. Owned by apps/server/src/modules/billing. See docs/API.md.
 * `Plan` and `SubscriptionSummary` are also used by auth (/auth/me) and admin.
 * The admin plan / subscription-grant endpoints (`/admin/plans`, `/admin/users/{id}/subscription`) are
 * implemented by the billing module too, so their schemas live here.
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

// ---------------------------------------------------------------------------------------------------------
// Customer endpoints (/plans, /billing/*)
// ---------------------------------------------------------------------------------------------------------

/** GET /plans → Plan[] */
export const PlanList = z.array(Plan);
export type PlanList = z.infer<typeof PlanList>;

/** GET /billing/subscription → SubscriptionSummary | null */
export const CurrentSubscription = SubscriptionSummary.nullable();
export type CurrentSubscription = z.infer<typeof CurrentSubscription>;

/** POST /billing/checkout */
export const CheckoutRequest = z.object({ planId: Id });
export type CheckoutRequest = z.infer<typeof CheckoutRequest>;

/**
 * Where the client should send the browser next: Stripe Checkout, the Stripe Billing Portal, or (free plans)
 * `${PUBLIC_URL}/account?subscribed=1`. Returned by POST /billing/checkout and POST /billing/portal.
 */
export const BillingRedirect = z.object({ url: z.string().url() });
export type BillingRedirect = z.infer<typeof BillingRedirect>;

/** POST /billing/change-plan */
export const ChangePlanRequest = z.object({ planId: Id });
export type ChangePlanRequest = z.infer<typeof ChangePlanRequest>;

/** GET /billing/invoices?limit= (default 24, newest first) */
export const InvoicesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type InvoicesQuery = z.infer<typeof InvoicesQuery>;

/** One entry of the billing history (Stripe invoices). */
export const BillingInvoice = z.object({
  id: z.string(),
  number: z.string().nullable(),
  /** Invoice total in minor units. */
  amountCents: z.number().int(),
  currency: z.string(),
  /** Stripe invoice status: `draft`, `open`, `paid`, `uncollectible` or `void`. */
  status: z.string(),
  createdAt: IsoDateTime,
  hostedInvoiceUrl: z.string().nullable(),
  pdfUrl: z.string().nullable(),
});
export type BillingInvoice = z.infer<typeof BillingInvoice>;

export const BillingInvoiceList = z.array(BillingInvoice);
export type BillingInvoiceList = z.infer<typeof BillingInvoiceList>;

/** POST /billing/webhook acknowledgement (consumed by Stripe, not by apps). */
export const WebhookAck = z.object({
  received: z.literal(true),
  /** The event id was already processed (Stripe retry / duplicate delivery). */
  duplicate: z.boolean().optional(),
  /** The event type is not handled by ViauCloudy. */
  ignored: z.boolean().optional(),
});
export type WebhookAck = z.infer<typeof WebhookAck>;

// ---------------------------------------------------------------------------------------------------------
// Admin endpoints (/admin/plans, /admin/users/{id}/subscription) — role admin/owner
// ---------------------------------------------------------------------------------------------------------

/** URL-safe plan identifier, e.g. "premium" or "movies-only". */
export const PlanSlug = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes');

/** ISO-4217 currency code, lowercase (Stripe style). */
export const CurrencyCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{3}$/, 'Use a 3-letter ISO currency code');

/** Plan as managed in the admin dashboard (includes inactive plans and Stripe linkage). */
export const AdminPlan = Plan.extend({
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  restrictLibraries: z.boolean(),
  /** Libraries linked to the plan (only enforced when `restrictLibraries` is true). */
  libraryIds: z.array(z.string().uuid()),
  stripeProductId: z.string().nullable(),
  stripePriceId: z.string().nullable(),
  /** Subscriptions currently granting access (trialing, active, past_due). */
  subscriberCount: z.number().int(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminPlan = z.infer<typeof AdminPlan>;

export const AdminPlanList = z.array(AdminPlan);
export type AdminPlanList = z.infer<typeof AdminPlanList>;

/** Editable plan fields (shared by create + update). */
const planFields = {
  slug: PlanSlug,
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(1000).nullable(),
  /** 0 = free plan (activates without payment). */
  priceCents: z.number().int().min(0).max(10_000_000),
  currency: CurrencyCode,
  interval: BillingInterval,
  trialDays: z.number().int().min(0).max(730),
  maxStreams: z.number().int().min(1).max(20),
  maxProfiles: z.number().int().min(1).max(10),
  maxQuality: Quality,
  downloadsEnabled: z.boolean(),
  maxDownloadDevices: z.number().int().min(0).max(50),
  restrictLibraries: z.boolean(),
  libraryIds: z.array(Id).max(200),
  features: z.array(z.string().trim().min(1).max(160)).max(20),
  isActive: z.boolean(),
  isFeatured: z.boolean(),
  sortOrder: z.number().int().min(-100_000).max(100_000),
};

/** POST /admin/plans. Omitted `currency` defaults to the `billing.currency` setting. */
export const CreatePlanRequest = z.object({
  ...planFields,
  description: planFields.description.default(null),
  currency: planFields.currency.optional(),
  interval: planFields.interval.default('month'),
  trialDays: planFields.trialDays.default(0),
  maxStreams: planFields.maxStreams.default(1),
  maxProfiles: planFields.maxProfiles.default(5),
  maxQuality: planFields.maxQuality.default('1080p'),
  downloadsEnabled: planFields.downloadsEnabled.default(false),
  maxDownloadDevices: planFields.maxDownloadDevices.default(0),
  restrictLibraries: planFields.restrictLibraries.default(false),
  libraryIds: planFields.libraryIds.default([]),
  features: planFields.features.default([]),
  isActive: planFields.isActive.default(true),
  isFeatured: planFields.isFeatured.default(false),
  sortOrder: planFields.sortOrder.default(0),
});
export type CreatePlanRequest = z.infer<typeof CreatePlanRequest>;
/** What a client sends to POST /admin/plans (fields with defaults may be omitted). */
export type CreatePlanInput = z.input<typeof CreatePlanRequest>;

/**
 * PATCH /admin/plans/{id} — any subset of fields. Changing price, currency or interval creates a new Stripe
 * Price (existing subscribers keep their current price until they change plan).
 */
export const UpdatePlanRequest = z.object(planFields).partial();
export type UpdatePlanRequest = z.infer<typeof UpdatePlanRequest>;
export type UpdatePlanInput = z.input<typeof UpdatePlanRequest>;

/** POST /admin/users/{id}/subscription — grant/replace a manual (complimentary) subscription. */
export const GrantSubscriptionRequest = z.object({
  planId: Id,
  /** When the grant ends; null/omitted = no expiry. Must be in the future. */
  currentPeriodEnd: IsoDateTime.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type GrantSubscriptionRequest = z.infer<typeof GrantSubscriptionRequest>;

/**
 * `?force=true` cancels an existing Stripe subscription immediately (at Stripe) before granting; without it
 * the grant is refused with 409 when the user pays through Stripe.
 */
export const GrantSubscriptionQuery = z.object({
  force: z.enum(['true', 'false', '1', '0']).optional(),
});
export type GrantSubscriptionQuery = z.infer<typeof GrantSubscriptionQuery>;
