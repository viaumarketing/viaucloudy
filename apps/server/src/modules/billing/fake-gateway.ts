import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import {
  normalizeInvoice,
  normalizeSubscription,
  paymentMethodFingerprintOf,
  type CheckoutSessionInput,
  type GatewayInvoice,
  type GatewaySubscription,
  type StripeEvent,
  type StripeGateway,
} from './gateway';

/**
 * In-memory Stripe for tests (and local demos without a Stripe account). Keeps Stripe-shaped raw objects so
 * the same normalizers as production run, records every call, verifies webhook signatures with Stripe's own
 * algorithm, and lets tests inject failures.
 */

export interface FakeCustomer {
  id: string;
  email: string;
  name: string | null;
  metadata: Record<string, string>;
}
export interface FakeProduct {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  metadata: Record<string, string>;
}
export interface FakePrice {
  id: string;
  product: string;
  unit_amount: number;
  currency: string;
  interval: 'month' | 'year';
  active: boolean;
  metadata: Record<string, string>;
}
export interface FakeCheckoutSession extends CheckoutSessionInput {
  id: string;
  url: string;
}

type Method = keyof StripeGateway;

const DAY = 86_400;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const clone = <T>(v: T): T => structuredClone(v);

export class FakeStripeGateway implements StripeGateway {
  readonly calls: Array<{ method: Method; args: unknown[] }> = [];
  readonly customers = new Map<string, FakeCustomer>();
  readonly products = new Map<string, FakeProduct>();
  readonly prices = new Map<string, FakePrice>();
  readonly checkoutSessions = new Map<string, FakeCheckoutSession>();
  /** Raw Stripe subscription objects by id. */
  readonly subscriptions = new Map<string, Stripe.Subscription>();
  /** Raw Stripe invoices by customer id (any order; listInvoices sorts newest first). */
  readonly invoices = new Map<string, Stripe.Invoice[]>();
  private readonly failures = new Map<Method, Error>();
  private declineUpgrade = false;
  private seq = 0;

  /** Webhook signature header for a payload (what Stripe sends as `Stripe-Signature`). */
  static signPayload(payload: string, secret: string): string {
    return Stripe.webhooks.generateTestHeaderString({ payload, secret });
  }

  /** Make the next call of `method` throw `error` (e.g. a Stripe outage). */
  failNext(method: Method, error: Error = Object.assign(new Error('Stripe is unavailable'), { type: 'StripeConnectionError' })): void {
    this.failures.set(method, error);
  }

  /**
   * The next price change's payment fails (card declined): like Stripe with `payment_behavior:
   * pending_if_incomplete`, the subscription keeps its old price and the change waits in `pending_update`.
   */
  declineNextUpgradePayment(): void {
    this.declineUpgrade = true;
  }

  callsOf(method: Method): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => c.args);
  }

  private record(method: Method, args: unknown[]): void {
    this.calls.push({ method, args: clone(args) });
    const failure = this.failures.get(method);
    if (failure) {
      this.failures.delete(method);
      throw failure;
    }
  }

  private id(prefix: string): string {
    return `${prefix}_fake${String(++this.seq).padStart(4, '0')}${randomBytes(6).toString('hex')}`;
  }

  // ---- StripeGateway ------------------------------------------------------------------------------------

  async createCustomer(input: { email: string; name?: string | null; metadata: Record<string, string> }) {
    this.record('createCustomer', [input]);
    const customer: FakeCustomer = { id: this.id('cus'), email: input.email, name: input.name ?? null, metadata: { ...input.metadata } };
    this.customers.set(customer.id, customer);
    return { id: customer.id };
  }

  async updateCustomer(id: string, input: { email: string }) {
    this.record('updateCustomer', [id, input]);
    const customer = this.customers.get(id);
    if (!customer) throw notFound('customer', id);
    customer.email = input.email;
  }

  async createCheckoutSession(input: CheckoutSessionInput) {
    this.record('createCheckoutSession', [input]);
    if (!this.customers.has(input.customerId)) throw notFound('customer', input.customerId, 'customer');
    const price = this.prices.get(input.priceId);
    if (!price) throw notFound('price', input.priceId, 'line_items[0][price]');
    if (!price.active) throw Object.assign(new Error(`The price specified is inactive: ${input.priceId}`), { type: 'StripeInvalidRequestError', statusCode: 400 });
    const id = `cs_test_${randomBytes(12).toString('hex')}`;
    const session: FakeCheckoutSession = { ...clone(input), id, url: `https://checkout.stripe.com/c/pay/${id}` };
    this.checkoutSessions.set(id, session);
    return { id, url: session.url };
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }) {
    this.record('createPortalSession', [input]);
    if (!this.customers.has(input.customerId)) throw notFound('customer', input.customerId);
    return { url: `https://billing.stripe.com/p/session/test_${randomBytes(12).toString('hex')}` };
  }

  async retrieveSubscription(id: string): Promise<GatewaySubscription | null> {
    this.record('retrieveSubscription', [id]);
    const raw = this.subscriptions.get(id);
    return raw ? normalizeSubscription(clone(raw)) : null;
  }

  async updateSubscription(
    id: string,
    input: { priceId?: string; cancelAtPeriodEnd?: boolean; metadata?: Record<string, string> },
  ): Promise<GatewaySubscription> {
    this.record('updateSubscription', [id, input]);
    const raw = this.subscriptions.get(id);
    if (!raw) throw notFound('subscription', id);
    if (raw.status === 'canceled' || raw.status === 'incomplete_expired') {
      throw Object.assign(new Error('A canceled subscription can only update its cancellation_details and metadata.'), {
        type: 'StripeInvalidRequestError',
        statusCode: 400,
      });
    }
    if (input.priceId) {
      const price = this.prices.get(input.priceId);
      if (!price) throw notFound('price', input.priceId);
      const item = raw.items.data[0]!;
      if (this.declineUpgrade) {
        this.declineUpgrade = false;
        raw.pending_update = {
          billing_cycle_anchor: null,
          expires_at: nowSeconds() + 23 * 3600,
          subscription_items: [{ ...item, price: this.rawPrice(price) }],
          trial_end: null,
          trial_from_plan: null,
        } as unknown as Stripe.Subscription.PendingUpdate;
        // Nothing else is applied (metadata is only written once the change applies, see the real gateway).
        return normalizeSubscription(clone(raw));
      }
      item.price = this.rawPrice(price);
      raw.pending_update = null;
    }
    if (input.cancelAtPeriodEnd !== undefined) {
      // Like Stripe: cancel_at_period_end also fills cancel_at with the period end; resuming clears both.
      raw.cancel_at_period_end = input.cancelAtPeriodEnd;
      raw.cancel_at = input.cancelAtPeriodEnd ? (raw.items.data[0]?.current_period_end ?? null) : null;
      raw.canceled_at = input.cancelAtPeriodEnd ? nowSeconds() : null;
    }
    if (input.metadata) raw.metadata = { ...raw.metadata, ...input.metadata };
    return normalizeSubscription(clone(raw));
  }

  async cancelSubscriptionNow(id: string): Promise<GatewaySubscription | null> {
    this.record('cancelSubscriptionNow', [id]);
    const raw = this.subscriptions.get(id);
    if (!raw) return null;
    if (raw.status !== 'canceled' && raw.status !== 'incomplete_expired') {
      raw.status = 'canceled';
      raw.canceled_at = nowSeconds();
      raw.ended_at = nowSeconds();
    }
    return normalizeSubscription(clone(raw));
  }

  async paymentMethodFingerprint(subscriptionId: string): Promise<string | null> {
    this.record('paymentMethodFingerprint', [subscriptionId]);
    const raw = this.subscriptions.get(subscriptionId);
    if (!raw) throw notFound('subscription', subscriptionId);
    return paymentMethodFingerprintOf(raw.default_payment_method);
  }

  async listInvoices(customerId: string, opts: { limit?: number } = {}): Promise<GatewayInvoice[]> {
    this.record('listInvoices', [customerId, opts]);
    const list = [...(this.invoices.get(customerId) ?? [])].sort((a, b) => b.created - a.created);
    return list.slice(0, opts.limit ?? 24).map(normalizeInvoice);
  }

  async createProduct(input: { name: string; description?: string | null; metadata: Record<string, string> }) {
    this.record('createProduct', [input]);
    const product: FakeProduct = {
      id: this.id('prod'),
      name: input.name,
      description: input.description || null,
      active: true,
      metadata: { ...input.metadata },
    };
    this.products.set(product.id, product);
    return { id: product.id };
  }

  async updateProduct(id: string, input: { name?: string; description?: string | null; active?: boolean }) {
    this.record('updateProduct', [id, input]);
    const product = this.products.get(id);
    if (!product) throw notFound('product', id);
    if (input.name !== undefined) product.name = input.name;
    if (input.description !== undefined) product.description = input.description || null;
    if (input.active !== undefined) product.active = input.active;
  }

  async createPrice(input: { productId: string; unitAmount: number; currency: string; interval: 'month' | 'year'; metadata: Record<string, string> }) {
    this.record('createPrice', [input]);
    if (!this.products.has(input.productId)) throw notFound('product', input.productId);
    const price: FakePrice = {
      id: this.id('price'),
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      interval: input.interval,
      active: true,
      metadata: { ...input.metadata },
    };
    this.prices.set(price.id, price);
    return { id: price.id };
  }

  async archivePrice(priceId: string) {
    this.record('archivePrice', [priceId]);
    const price = this.prices.get(priceId);
    if (price) price.active = false;
  }

  constructWebhookEvent(payload: Buffer | string, signature: string, secret: string): StripeEvent {
    this.record('constructWebhookEvent', [signature]);
    return Stripe.webhooks.constructEvent(payload, signature, secret);
  }

  // ---- Test helpers (simulate what happens on Stripe's side) --------------------------------------------

  /** Store/replace a raw Stripe subscription object (e.g. from a fixture). */
  putSubscription(raw: Stripe.Subscription): Stripe.Subscription {
    this.subscriptions.set(raw.id, clone(raw));
    return clone(raw);
  }

  /** Mutate a stored subscription (status changes etc.) and return the new raw object. */
  patchSubscription(id: string, patch: Partial<Stripe.Subscription>): Stripe.Subscription {
    const raw = this.subscriptions.get(id);
    if (!raw) throw notFound('subscription', id);
    Object.assign(raw, clone(patch));
    return clone(raw);
  }

  rawSubscription(id: string): Stripe.Subscription {
    const raw = this.subscriptions.get(id);
    if (!raw) throw notFound('subscription', id);
    return clone(raw);
  }

  /**
   * Simulate the customer finishing Stripe Checkout: creates the subscription (trialing when the session had
   * a trial, else active) paid by a card with `cardFingerprint` (a fresh one by default), and returns the raw
   * subscription + the completed Checkout Session object.
   */
  completeCheckout(
    sessionId: string,
    opts: { cardFingerprint?: string } = {},
  ): { subscription: Stripe.Subscription; session: Record<string, unknown> } {
    const session = this.checkoutSessions.get(sessionId);
    if (!session) throw notFound('checkout.session', sessionId);
    const price = this.prices.get(session.priceId)!;
    const now = nowSeconds();
    const trialDays = session.trialPeriodDays ?? 0;
    const periodEnd = trialDays ? now + trialDays * DAY : now + (price.interval === 'year' ? 365 : 30) * DAY;
    const subId = this.id('sub');
    const raw = {
      id: subId,
      object: 'subscription',
      billing_cycle_anchor: periodEnd,
      cancel_at: null,
      cancel_at_period_end: false,
      canceled_at: null,
      collection_method: 'charge_automatically',
      created: now,
      currency: price.currency,
      customer: session.customerId,
      default_payment_method: {
        id: this.id('pm'),
        object: 'payment_method',
        type: 'card',
        card: { brand: 'visa', last4: '4242', fingerprint: opts.cardFingerprint ?? `fp_${randomBytes(8).toString('hex')}` },
        customer: session.customerId,
      },
      ended_at: null,
      items: {
        object: 'list',
        data: [
          {
            id: this.id('si'),
            object: 'subscription_item',
            created: now,
            current_period_start: now,
            current_period_end: periodEnd,
            metadata: {},
            price: this.rawPrice(price),
            quantity: 1,
            subscription: subId,
          },
        ],
        has_more: false,
        url: `/v1/subscription_items?subscription=${subId}`,
      },
      latest_invoice: this.id('in'),
      livemode: false,
      metadata: { ...session.metadata },
      start_date: now,
      status: trialDays ? 'trialing' : 'active',
      trial_end: trialDays ? periodEnd : null,
      trial_start: trialDays ? now : null,
    } as unknown as Stripe.Subscription;
    this.subscriptions.set(subId, raw);
    const completed = {
      id: session.id,
      object: 'checkout.session',
      allow_promotion_codes: true,
      cancel_url: session.cancelUrl,
      client_reference_id: session.clientReferenceId,
      created: now,
      currency: price.currency,
      customer: session.customerId,
      livemode: false,
      metadata: { ...session.metadata },
      mode: 'subscription',
      payment_status: trialDays ? 'no_payment_required' : 'paid',
      status: 'complete',
      subscription: subId,
      success_url: session.successUrl,
      url: null,
    };
    return { subscription: clone(raw), session: completed };
  }

  /** Add an invoice for a customer (raw Stripe invoice). */
  addInvoice(customerId: string, invoice: Stripe.Invoice): void {
    this.invoices.set(customerId, [...(this.invoices.get(customerId) ?? []), clone(invoice)]);
  }

  private rawPrice(price: FakePrice): Stripe.Price {
    return {
      id: price.id,
      object: 'price',
      active: price.active,
      currency: price.currency,
      metadata: { ...price.metadata },
      product: price.product,
      recurring: { interval: price.interval, interval_count: 1, usage_type: 'licensed' },
      type: 'recurring',
      unit_amount: price.unit_amount,
    } as unknown as Stripe.Price;
  }
}

/** Mirrors Stripe's `resource_missing` invalid-request errors (`param` names the offending parameter). */
function notFound(kind: string, id: string, param?: string): Error {
  return Object.assign(new Error(`No such ${kind}: '${id}'`), {
    type: 'StripeInvalidRequestError',
    code: 'resource_missing',
    statusCode: 404,
    ...(param ? { param } : {}),
  });
}
