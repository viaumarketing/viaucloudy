import Stripe from 'stripe';
import { beforeEach, describe, expect, it } from 'vitest';
import { isStripeNotFound, StripeApiGateway } from './stripe-gateway';
import { loadFixture, type Json } from './test-support';

/**
 * The production gateway against a mocked Stripe HTTP API (no network): asserts the exact wire parameters the
 * official SDK sends for each call, and how responses/errors are mapped. Responses are realistic Stripe JSON.
 */

interface WireCall {
  method: string;
  path: string;
  query: Record<string, string>;
  params: Record<string, string>;
}

const vars = {
  EVENT_ID: 'evt_1',
  USER_ID: '11111111-1111-4111-8111-111111111111',
  PLAN_ID: '22222222-2222-4222-8222-222222222222',
  CUSTOMER_ID: 'cus_live1',
  SUBSCRIPTION_ID: 'sub_live1',
  PRICE_ID: 'price_live1',
  PRODUCT_ID: 'prod_live1',
};

const stripeError = (status: number, code: string, message: string, param?: string) => ({
  status,
  body: { error: { type: 'invalid_request_error', code, message, ...(param ? { param } : {}) } },
});

describe('billing: StripeApiGateway (mocked Stripe API)', () => {
  let calls: WireCall[];
  let routes: Map<string, (call: WireCall) => { status?: number; body: Json }>;
  let gateway: StripeApiGateway;

  const on = (method: string, path: string, respond: (call: WireCall) => { status?: number; body: Json }) =>
    routes.set(`${method} ${path}`, respond);
  const subscription = (patch: Json = {}): Json => ({ ...loadFixture('customer.subscription.updated', vars).data.object, ...patch });

  beforeEach(() => {
    calls = [];
    routes = new Map();
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      const call: WireCall = {
        method: init.method ?? 'GET',
        path: u.pathname,
        query: Object.fromEntries(u.searchParams),
        params: init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {},
      };
      calls.push(call);
      const handler = routes.get(`${call.method} ${call.path}`);
      const { status = 200, body } = handler ? handler(call) : stripeError(404, 'resource_missing', `Unrecognized request URL (${call.method}: ${call.path})`);
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
    }) as unknown as typeof fetch;
    gateway = new StripeApiGateway('sk_test_offline', { httpClient: Stripe.createFetchHttpClient(fetchImpl), maxNetworkRetries: 0 });
  });

  it('creates Checkout Sessions with the subscription parameters from the spec', async () => {
    on('POST', '/v1/checkout/sessions', () => ({ body: { id: 'cs_test_1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_1' } }));
    const input = {
      customerId: 'cus_1',
      priceId: 'price_1',
      clientReferenceId: vars.USER_ID,
      metadata: { userId: vars.USER_ID, planId: vars.PLAN_ID },
      successUrl: 'https://watch.example.com/account?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://watch.example.com/plans?checkout=canceled',
    };
    expect(await gateway.createCheckoutSession({ ...input, trialPeriodDays: 7 })).toEqual({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    expect(calls[0]!.params).toEqual({
      mode: 'subscription',
      customer: 'cus_1',
      client_reference_id: vars.USER_ID,
      'line_items[0][price]': 'price_1',
      'line_items[0][quantity]': '1',
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      allow_promotion_codes: 'true',
      // A card is collected even for a trial: one trial per card (billing-3) and the first charge need it.
      payment_method_collection: 'always',
      'metadata[userId]': vars.USER_ID,
      'metadata[planId]': vars.PLAN_ID,
      'subscription_data[metadata][userId]': vars.USER_ID,
      'subscription_data[metadata][planId]': vars.PLAN_ID,
      'subscription_data[trial_period_days]': '7',
    });

    await gateway.createCheckoutSession(input);
    expect(calls[1]!.params).not.toHaveProperty('subscription_data[trial_period_days]');
    for (const key of ['automatic_tax[enabled]', 'billing_address_collection', 'customer_update[address]']) {
      expect(calls[1]!.params).not.toHaveProperty(key);
    }
  });

  it('switches on Stripe Tax for Checkout when asked (automatic tax + required, saved billing address)', async () => {
    on('POST', '/v1/checkout/sessions', () => ({ body: { id: 'cs_tax', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_tax' } }));
    await gateway.createCheckoutSession({
      customerId: 'cus_1',
      priceId: 'price_1',
      clientReferenceId: vars.USER_ID,
      metadata: { userId: vars.USER_ID, planId: vars.PLAN_ID },
      successUrl: 'https://watch.example.com/account',
      cancelUrl: 'https://watch.example.com/plans',
      automaticTax: true,
    });
    expect(calls[0]!.params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_1',
      'automatic_tax[enabled]': 'true',
      billing_address_collection: 'required',
      'customer_update[address]': 'auto',
    });
  });

  it('creates customers, portal sessions, products and recurring prices', async () => {
    on('POST', '/v1/customers', () => ({ body: { id: 'cus_new', object: 'customer' } }));
    on('POST', '/v1/billing_portal/sessions', () => ({ body: { id: 'bps_1', object: 'billing_portal.session', url: 'https://billing.stripe.com/p/session/x' } }));
    on('POST', '/v1/products', () => ({ body: { id: 'prod_new', object: 'product' } }));
    on('POST', '/v1/prices', () => ({ body: { id: 'price_new', object: 'price' } }));

    expect(await gateway.createCustomer({ email: 'a@example.com', name: null, metadata: { userId: vars.USER_ID } })).toEqual({ id: 'cus_new' });
    expect(calls.at(-1)!.params).toEqual({ email: 'a@example.com', 'metadata[userId]': vars.USER_ID });

    on('POST', '/v1/customers/cus_new', () => ({ body: { id: 'cus_new', object: 'customer', email: 'b@example.com' } }));
    await gateway.updateCustomer('cus_new', { email: 'b@example.com' });
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/v1/customers/cus_new', params: { email: 'b@example.com' } });

    expect(await gateway.createPortalSession({ customerId: 'cus_new', returnUrl: 'https://watch.example.com/account' })).toEqual({
      url: 'https://billing.stripe.com/p/session/x',
    });
    expect(calls.at(-1)!.params).toEqual({ customer: 'cus_new', return_url: 'https://watch.example.com/account' });

    await gateway.createProduct({ name: 'Premium', description: '', metadata: { planId: vars.PLAN_ID } });
    expect(calls.at(-1)!.params).toEqual({ name: 'Premium', 'metadata[planId]': vars.PLAN_ID }); // Stripe rejects ''

    await gateway.createPrice({ productId: 'prod_new', unitAmount: 19990, currency: 'eur', interval: 'year', metadata: { planId: vars.PLAN_ID } });
    expect(calls.at(-1)!.params).toEqual({
      product: 'prod_new',
      unit_amount: '19990',
      currency: 'eur',
      'recurring[interval]': 'year',
      'metadata[planId]': vars.PLAN_ID,
    });
  });

  it('retrieves and normalizes subscriptions; unknown ids are null, other errors propagate', async () => {
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: subscription() }));
    on('GET', '/v1/subscriptions/sub_gone', () => stripeError(404, 'resource_missing', "No such subscription: 'sub_gone'", 'id'));
    on('GET', '/v1/subscriptions/sub_boom', () => ({ status: 500, body: { error: { type: 'api_error', message: 'Something went wrong' } } }));

    expect(await gateway.retrieveSubscription('sub_live1')).toMatchObject({
      id: 'sub_live1',
      status: 'active',
      priceId: 'price_live1',
      productId: 'prod_live1',
      currentPeriodEnd: new Date(1767398518 * 1000),
    });
    expect(await gateway.retrieveSubscription('sub_gone')).toBeNull();
    const err = await gateway.retrieveSubscription('sub_boom').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isStripeNotFound(err)).toBe(false);
  });

  it('swaps the price of the subscription item, paid first (always_invoice + pending_if_incomplete)', async () => {
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: subscription() }));
    on('POST', '/v1/subscriptions/sub_live1', () => ({ body: subscription() }));
    const updated = await gateway.updateSubscription('sub_live1', { priceId: 'price_premium', metadata: { planId: vars.PLAN_ID } });
    expect(updated.pendingUpdate).toBe(false);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /v1/subscriptions/sub_live1',
      'POST /v1/subscriptions/sub_live1',
      'POST /v1/subscriptions/sub_live1',
    ]);
    // The upgrade is invoiced and charged at once; an unpaid change stays pending instead of applying on credit.
    expect(calls[1]!.params).toEqual({
      'items[0][id]': 'si_TUa2cmQbQ1Yh3x',
      'items[0][price]': 'price_premium',
      proration_behavior: 'always_invoice',
      payment_behavior: 'pending_if_incomplete',
    });
    // Metadata follows once the change has applied (a pending update accepts only a few parameters).
    expect(calls[2]!.params).toEqual({ 'metadata[planId]': vars.PLAN_ID });
  });

  it('reports a price change whose payment failed as pending and writes nothing else', async () => {
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: subscription() }));
    on('POST', '/v1/subscriptions/sub_live1', () => ({
      body: subscription({ pending_update: { expires_at: 1767398518, subscription_items: [], billing_cycle_anchor: null, trial_end: null } }),
    }));
    const updated = await gateway.updateSubscription('sub_live1', { priceId: 'price_premium', metadata: { planId: vars.PLAN_ID } });
    expect(updated).toMatchObject({ pendingUpdate: true, priceId: 'price_live1' });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST']);
  });

  it('reads the fingerprint of the payment method paying a subscription', async () => {
    on('GET', '/v1/subscriptions/sub_live1', () => ({
      body: subscription({ default_payment_method: { id: 'pm_1', object: 'payment_method', type: 'card', card: { fingerprint: 'fp_card_1' } } }),
    }));
    expect(await gateway.paymentMethodFingerprint('sub_live1')).toBe('fp_card_1');
    expect(calls[0]!.query).toEqual({ 'expand[0]': 'default_payment_method', 'expand[1]': 'customer.invoice_settings.default_payment_method' });

    // No own default: the customer's default payment method; a SEPA debit has a fingerprint too.
    on('GET', '/v1/subscriptions/sub_live1', () => ({
      body: subscription({
        default_payment_method: null,
        customer: { id: 'cus_1', object: 'customer', invoice_settings: { default_payment_method: { id: 'pm_2', type: 'sepa_debit', sepa_debit: { fingerprint: 'fp_iban' } } } },
      }),
    }));
    expect(await gateway.paymentMethodFingerprint('sub_live1')).toBe('fp_iban');
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: subscription({ default_payment_method: null }) }));
    expect(await gateway.paymentMethodFingerprint('sub_live1')).toBeNull();
  });

  it('cancel/resume: cancel_at_period_end, and clears a cancellation scheduled through cancel_at', async () => {
    let current = subscription();
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: current }));
    on('POST', '/v1/subscriptions/sub_live1', () => ({ body: current }));

    await gateway.updateSubscription('sub_live1', { cancelAtPeriodEnd: true });
    expect(calls.map((c) => c.method)).toEqual(['POST']); // no read needed
    expect(calls[0]!.params).toEqual({ cancel_at_period_end: 'true' });

    current = subscription({ cancel_at_period_end: true, cancel_at: 1767398518 });
    calls.length = 0;
    await gateway.updateSubscription('sub_live1', { cancelAtPeriodEnd: false });
    expect(calls[1]!.params).toEqual({ cancel_at_period_end: 'false' });

    // Scheduled for a date (Dashboard / Billing Portal): Stripe refuses both parameters at once, so only cancel_at.
    current = subscription({ cancel_at_period_end: false, cancel_at: 1767398518 });
    calls.length = 0;
    const resumed = await gateway.updateSubscription('sub_live1', { cancelAtPeriodEnd: false });
    expect(calls[1]!.params).toEqual({ cancel_at: '' });
    expect(resumed.cancelAtPeriodEnd).toBe(true); // (mock echoes the unchanged object) — scheduled counts as canceling
  });

  it('cancels immediately only when the subscription is still running', async () => {
    let current = subscription();
    on('GET', '/v1/subscriptions/sub_live1', () => ({ body: current }));
    on('DELETE', '/v1/subscriptions/sub_live1', () => ({ body: { ...current, status: 'canceled', canceled_at: 1767000000, ended_at: 1767000000 } }));

    expect(await gateway.cancelSubscriptionNow('sub_live1')).toMatchObject({ status: 'canceled', canceledAt: new Date(1767000000 * 1000) });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'DELETE']);

    current = subscription({ status: 'canceled' });
    calls.length = 0;
    expect(await gateway.cancelSubscriptionNow('sub_live1')).toMatchObject({ status: 'canceled' });
    expect(calls.map((c) => c.method)).toEqual(['GET']);
    expect(await gateway.cancelSubscriptionNow('sub_unknown')).toBeNull();
  });

  it('lists invoices for a customer and tolerates archiving unknown prices', async () => {
    const list = loadFixture('invoices.list', vars);
    on('GET', '/v1/invoices', () => ({ body: list }));
    on('POST', '/v1/prices/price_gone', () => stripeError(404, 'resource_missing', "No such price: 'price_gone'", 'price'));
    on('POST', '/v1/prices/price_old', () => ({ body: { id: 'price_old', object: 'price', active: false } }));

    const invoices = await gateway.listInvoices('cus_live1', { limit: 5 });
    expect(calls[0]!.query).toEqual({ customer: 'cus_live1', limit: '5' });
    expect(invoices[0]).toMatchObject({ id: 'in_1SZkQ2LkdIwHu7ixR5s6t7u8', amountCents: 1399, currency: 'usd', status: 'paid' });

    await gateway.archivePrice('price_old');
    expect(calls.at(-1)!.params).toEqual({ active: 'false' });
    await expect(gateway.archivePrice('price_gone')).resolves.toBeUndefined();
  });

  it('updates products (empty description unsets it)', async () => {
    on('POST', '/v1/products/prod_live1', () => ({ body: { id: 'prod_live1', object: 'product' } }));
    await gateway.updateProduct('prod_live1', { name: 'Standard HD', description: null, active: false });
    expect(calls[0]!.params).toEqual({ name: 'Standard HD', description: '', active: 'false' });
  });
});
