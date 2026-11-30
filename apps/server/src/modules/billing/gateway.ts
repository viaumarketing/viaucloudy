import type Stripe from 'stripe';
import { SubscriptionStatus, type BillingInterval } from '@viaucloudy/contracts';

/**
 * Everything the billing module needs from Stripe, behind one interface so tests (and offline installs) never
 * talk to the real API. `StripeApiGateway` (stripe-gateway.ts) is the production implementation and
 * `FakeStripeGateway` (fake-gateway.ts) an in-memory one for tests.
 *
 * Subscriptions/invoices are returned in a normalized, API-version-independent shape so the service does not
 * care where a given Stripe API version puts e.g. `current_period_end`.
 */

export type StripeEvent = Stripe.Event;

export interface GatewaySubscription {
  id: string;
  customerId: string;
  status: SubscriptionStatus;
  /** First subscription item (ViauCloudy subscriptions always have exactly one). */
  itemId: string | null;
  priceId: string | null;
  productId: string | null;
  currency: string | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: Date | null;
  trialEnd: Date | null;
  metadata: Record<string, string>;
  /**
   * A price change is waiting for its invoice to be paid (`pending_update`, see `updateSubscription`): the
   * subscription still has the old price until then, and Stripe drops the change if it is not paid in time.
   */
  pendingUpdate: boolean;
}

export interface GatewayInvoice {
  id: string;
  number: string | null;
  amountCents: number;
  currency: string;
  status: string;
  created: Date;
  hostedInvoiceUrl: string | null;
  pdfUrl: string | null;
}

export interface CheckoutSessionInput {
  customerId: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  clientReferenceId: string;
  /** Set on the session and copied to the subscription (subscription_data.metadata). */
  metadata: Record<string, string>;
  trialPeriodDays?: number;
  /**
   * Stripe Tax (setting `billing.automaticTax`): Stripe calculates sales tax / VAT from the customer's address,
   * which Checkout then requires and saves on the customer. Needs Stripe Tax set up in the Stripe account.
   */
  automaticTax?: boolean;
}

export interface StripeGateway {
  createCustomer(input: { email: string; name?: string | null; metadata: Record<string, string> }): Promise<{ id: string }>;
  updateCustomer(id: string, input: { email: string }): Promise<void>;
  createCheckoutSession(input: CheckoutSessionInput): Promise<{ id: string; url: string }>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Null when the subscription does not exist (deleted test data, wrong account). */
  retrieveSubscription(id: string): Promise<GatewaySubscription | null>;
  /**
   * Swap the price of the (single) subscription item and/or toggle cancel_at_period_end.
   * `cancelAtPeriodEnd: false` also clears a cancellation scheduled through `cancel_at`.
   *
   * A price change is **paid first**: the proration is invoiced and charged at once, and when that payment does
   * not succeed Stripe keeps the change pending (`pendingUpdate: true`, old price still in place) instead of
   * applying it. `metadata` is only written once the change is applied.
   */
  updateSubscription(
    id: string,
    input: { priceId?: string; cancelAtPeriodEnd?: boolean; metadata?: Record<string, string> },
  ): Promise<GatewaySubscription>;
  /** Cancel immediately. Already-ended subscriptions are returned as-is; null when it does not exist. */
  cancelSubscriptionNow(id: string): Promise<GatewaySubscription | null>;
  /**
   * Stripe's fingerprint of the payment method that pays for a subscription (the card, or bank account, entered
   * in Checkout): the same card has the same fingerprint in every customer. Null when there is none (yet), or
   * the method has no fingerprint (e.g. wallets without an underlying card).
   */
  paymentMethodFingerprint(subscriptionId: string): Promise<string | null>;
  /** Newest first. */
  listInvoices(customerId: string, opts?: { limit?: number }): Promise<GatewayInvoice[]>;
  createProduct(input: { name: string; description?: string | null; metadata: Record<string, string> }): Promise<{ id: string }>;
  updateProduct(id: string, input: { name?: string; description?: string | null; active?: boolean }): Promise<void>;
  createPrice(input: {
    productId: string;
    unitAmount: number;
    currency: string;
    interval: BillingInterval;
    metadata: Record<string, string>;
  }): Promise<{ id: string }>;
  /** Prices cannot be deleted at Stripe; archiving stops new purchases (existing subscriptions keep it). */
  archivePrice(priceId: string): Promise<void>;
  /** Verifies the `Stripe-Signature` header against the raw body. Throws when invalid. */
  constructWebhookEvent(payload: Buffer | string, signature: string, secret: string): StripeEvent;
}

// ---------------------------------------------------------------------------------------------------------
// Normalizers shared by the real and the fake gateway (and the webhook handler for event payloads).
// ---------------------------------------------------------------------------------------------------------

const fromUnix = (seconds: number | null | undefined): Date | null =>
  typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000) : null;

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === 'string' ? value : value.id;

function normalizeStatus(status: string): SubscriptionStatus {
  const parsed = SubscriptionStatus.safeParse(status);
  // Unknown future statuses must never grant access: treat them like an unfinished subscription.
  return parsed.success ? parsed.data : 'incomplete';
}

/** Legacy API versions (< 2025-03-31) exposed the billing period on the subscription itself. */
type LegacySubscriptionFields = { current_period_start?: number | null; current_period_end?: number | null };

export function normalizeSubscription(raw: Stripe.Subscription): GatewaySubscription {
  const item = raw.items?.data?.[0];
  const legacy = raw as unknown as LegacySubscriptionFields;
  // Newer API versions put current_period_start/end on subscription ITEMS; older ones on the subscription.
  const periodStart = item?.current_period_start ?? legacy.current_period_start ?? null;
  const periodEnd = item?.current_period_end ?? legacy.current_period_end ?? null;
  const price = item?.price;
  const metadata: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.metadata ?? {})) if (typeof v === 'string') metadata[k] = v;
  const status = normalizeStatus(raw.status);
  return {
    id: raw.id,
    customerId: idOf(raw.customer as string | { id: string }) ?? '',
    status,
    itemId: item?.id ?? null,
    priceId: price?.id ?? null,
    productId: price ? idOf(price.product as string | { id: string }) : null,
    currency: price?.currency ?? raw.currency ?? null,
    currentPeriodStart: fromUnix(periodStart),
    currentPeriodEnd: fromUnix(periodEnd),
    // A cancellation scheduled for a date (`cancel_at`, set by the Dashboard / Billing Portal) also means the
    // subscription is winding down — surface it like cancel_at_period_end so the account page offers "Resume".
    cancelAtPeriodEnd: !!raw.cancel_at_period_end || (raw.cancel_at != null && status !== 'canceled' && status !== 'incomplete_expired'),
    canceledAt: fromUnix(raw.canceled_at),
    trialEnd: fromUnix(raw.trial_end),
    metadata,
    pendingUpdate: raw.pending_update != null,
  };
}

/** The fingerprint of a (possibly expanded) PaymentMethod, whatever its type (`card.fingerprint`, `sepa_debit.fingerprint` …). */
export function paymentMethodFingerprintOf(pm: string | Stripe.PaymentMethod | null | undefined): string | null {
  if (!pm || typeof pm === 'string') return null;
  const details = (pm as unknown as Record<string, unknown>)[pm.type] as { fingerprint?: unknown } | null | undefined;
  return typeof details?.fingerprint === 'string' && details.fingerprint ? details.fingerprint : null;
}

/** Legacy API versions had `invoice.subscription`; newer ones `invoice.parent.subscription_details.subscription`. */
type LegacyInvoiceFields = { subscription?: string | { id: string } | null };

export function invoiceSubscriptionId(raw: Stripe.Invoice): string | null {
  const fromParent = raw.parent?.subscription_details?.subscription as string | { id: string } | undefined;
  return idOf(fromParent) ?? idOf((raw as unknown as LegacyInvoiceFields).subscription);
}

export function normalizeInvoice(raw: Stripe.Invoice): GatewayInvoice {
  return {
    id: raw.id ?? '',
    number: raw.number ?? null,
    amountCents: raw.total ?? raw.amount_due ?? 0,
    currency: raw.currency,
    status: raw.status ?? 'draft',
    created: fromUnix(raw.created) ?? new Date(0),
    hostedInvoiceUrl: raw.hosted_invoice_url ?? null,
    pdfUrl: raw.invoice_pdf ?? null,
  };
}
