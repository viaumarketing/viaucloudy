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

/** True for Stripe "No such subscription/price/..." errors. */
export function isStripeNotFound(err: unknown): boolean {
  const e = err as { code?: string; statusCode?: number } | null;
  return !!e && (e.code === 'resource_missing' || e.statusCode === 404);
}

const ENDED_STATUSES = new Set(['canceled', 'incomplete_expired']);

/** Production gateway backed by the official `stripe` SDK (uses the SDK's pinned API version). */
export class StripeApiGateway implements StripeGateway {
  private readonly stripe: Stripe;

  /** `httpClient` lets tests exercise the real SDK request encoding offline (Stripe.createFetchHttpClient). */
  constructor(secretKey: string, opts: { appVersion?: string; httpClient?: Stripe.HttpClient; maxNetworkRetries?: number } = {}) {
    this.stripe = new Stripe(secretKey, {
      maxNetworkRetries: opts.maxNetworkRetries ?? 2,
      timeout: 20_000,
      appInfo: { name: 'ViauCloudy', version: opts.appVersion },
      ...(opts.httpClient ? { httpClient: opts.httpClient } : {}),
    });
  }

  async createCustomer(input: { email: string; name?: string | null; metadata: Record<string, string> }) {
    const customer = await this.stripe.customers.create({
      email: input.email,
      name: input.name ?? undefined,
      metadata: input.metadata,
    });
    return { id: customer.id };
  }

  async updateCustomer(id: string, input: { email: string }) {
    await this.stripe.customers.update(id, { email: input.email });
  }

  async createCheckoutSession(input: CheckoutSessionInput) {
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: input.customerId,
      client_reference_id: input.clientReferenceId,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      allow_promotion_codes: true,
      // Explicit (it is the default): a card is collected even for a free trial, which is what lets a trial be
      // tied to the card (see paymentMethodFingerprint) and the first invoice be charged when the trial ends.
      payment_method_collection: 'always',
      metadata: input.metadata,
      subscription_data: {
        metadata: input.metadata,
        ...(input.trialPeriodDays ? { trial_period_days: input.trialPeriodDays } : {}),
      },
      ...(input.automaticTax
        ? {
            automatic_tax: { enabled: true },
            billing_address_collection: 'required' as const,
            // The customer already exists: store the address entered in Checkout on it (Stripe Tax requires it).
            customer_update: { address: 'auto' as const },
          }
        : {}),
    });
    if (!session.url) throw new Error('Stripe did not return a Checkout URL');
    return { id: session.id, url: session.url };
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }) {
    const session = await this.stripe.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl });
    return { url: session.url };
  }

  async retrieveSubscription(id: string): Promise<GatewaySubscription | null> {
    try {
      return normalizeSubscription(await this.stripe.subscriptions.retrieve(id));
    } catch (err) {
      if (isStripeNotFound(err)) return null;
      throw err;
    }
  }

  async updateSubscription(
    id: string,
    input: { priceId?: string; cancelAtPeriodEnd?: boolean; metadata?: Record<string, string> },
  ): Promise<GatewaySubscription> {
    const params: Stripe.SubscriptionUpdateParams = {};
    const current = input.priceId || input.cancelAtPeriodEnd === false ? await this.stripe.subscriptions.retrieve(id) : null;
    if (input.priceId) {
      const item = current!.items.data[0];
      if (!item) throw new Error(`Stripe subscription ${id} has no items`);
      // Paid first: the proration is invoiced and charged right away (always_invoice), and if that payment
      // fails Stripe keeps the change in `pending_update` (old price stays) instead of granting the new plan on
      // credit (create_prorations / the default allow_incomplete would switch at once and bill later).
      // A pending update only accepts a few parameters, so it is sent alone; metadata follows once applied.
      const updated = await this.stripe.subscriptions.update(id, {
        items: [{ id: item.id, price: input.priceId }],
        proration_behavior: 'always_invoice',
        payment_behavior: 'pending_if_incomplete',
      });
      if (updated.pending_update) return normalizeSubscription(updated);
      if (input.cancelAtPeriodEnd === undefined && !input.metadata) return normalizeSubscription(updated);
    }
    if (input.cancelAtPeriodEnd === true) {
      params.cancel_at_period_end = true;
    } else if (input.cancelAtPeriodEnd === false) {
      // Stripe rejects sending both parameters. A cancellation scheduled for a date (Dashboard / Billing
      // Portal) lives in `cancel_at` and is cleared with an empty string; otherwise unset cancel_at_period_end.
      if (current!.cancel_at && !current!.cancel_at_period_end) params.cancel_at = '';
      else params.cancel_at_period_end = false;
    }
    if (input.metadata) params.metadata = input.metadata;
    return normalizeSubscription(await this.stripe.subscriptions.update(id, params));
  }

  async cancelSubscriptionNow(id: string): Promise<GatewaySubscription | null> {
    const current = await this.retrieveSubscription(id);
    if (!current || ENDED_STATUSES.has(current.status)) return current;
    return normalizeSubscription(await this.stripe.subscriptions.cancel(id));
  }

  async paymentMethodFingerprint(subscriptionId: string): Promise<string | null> {
    const sub = await this.stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['default_payment_method', 'customer.invoice_settings.default_payment_method'],
    });
    const own = paymentMethodFingerprintOf(sub.default_payment_method);
    if (own) return own;
    // Fallback: the customer's default (Checkout normally sets the subscription's own default).
    const customer = typeof sub.customer === 'object' && !('deleted' in sub.customer && sub.customer.deleted) ? sub.customer : null;
    return paymentMethodFingerprintOf((customer as Stripe.Customer | null)?.invoice_settings?.default_payment_method);
  }

  async listInvoices(customerId: string, opts: { limit?: number } = {}): Promise<GatewayInvoice[]> {
    const list = await this.stripe.invoices.list({ customer: customerId, limit: opts.limit ?? 24 });
    return list.data.map(normalizeInvoice);
  }

  async createProduct(input: { name: string; description?: string | null; metadata: Record<string, string> }) {
    const product = await this.stripe.products.create({
      name: input.name,
      // Stripe rejects empty descriptions.
      description: input.description || undefined,
      metadata: input.metadata,
    });
    return { id: product.id };
  }

  async updateProduct(id: string, input: { name?: string; description?: string | null; active?: boolean }) {
    const params: Stripe.ProductUpdateParams = {};
    if (input.name !== undefined) params.name = input.name;
    if (input.description !== undefined) params.description = input.description ?? ''; // '' unsets
    if (input.active !== undefined) params.active = input.active;
    await this.stripe.products.update(id, params);
  }

  async createPrice(input: {
    productId: string;
    unitAmount: number;
    currency: string;
    interval: 'month' | 'year';
    metadata: Record<string, string>;
  }) {
    const price = await this.stripe.prices.create({
      product: input.productId,
      unit_amount: input.unitAmount,
      currency: input.currency,
      recurring: { interval: input.interval },
      metadata: input.metadata,
    });
    return { id: price.id };
  }

  async archivePrice(priceId: string) {
    try {
      await this.stripe.prices.update(priceId, { active: false });
    } catch (err) {
      if (!isStripeNotFound(err)) throw err;
    }
  }

  constructWebhookEvent(payload: Buffer | string, signature: string, secret: string): StripeEvent {
    return this.stripe.webhooks.constructEvent(payload, signature, secret);
  }
}
