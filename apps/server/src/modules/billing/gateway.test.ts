import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { FakeStripeGateway } from './fake-gateway';
import { invoiceSubscriptionId, normalizeInvoice, normalizeSubscription } from './gateway';
import { StripeApiGateway } from './stripe-gateway';
import { loadFixture } from './test-support';

const vars = {
  EVENT_ID: 'evt_1',
  USER_ID: 'u',
  PLAN_ID: 'p',
  CUSTOMER_ID: 'cus_1',
  SUBSCRIPTION_ID: 'sub_1',
  PRICE_ID: 'price_1',
  PRODUCT_ID: 'prod_1',
};

describe('billing: Stripe gateway (offline)', () => {
  it('the production gateway verifies webhook signatures with the SDK', () => {
    const gateway = new StripeApiGateway('sk_test_offline');
    const payload = JSON.stringify(loadFixture('payment_intent.succeeded', vars));
    const event = gateway.constructWebhookEvent(Buffer.from(payload), FakeStripeGateway.signPayload(payload, 'whsec_a'), 'whsec_a');
    expect(event).toMatchObject({ id: 'evt_1', type: 'payment_intent.succeeded' });
    expect(() => gateway.constructWebhookEvent(payload, FakeStripeGateway.signPayload(payload, 'whsec_b'), 'whsec_a')).toThrow();
  });

  it('normalizes subscriptions from current and legacy API versions', () => {
    const current = normalizeSubscription(loadFixture('customer.subscription.updated', vars).data.object as Stripe.Subscription);
    expect(current).toMatchObject({
      id: 'sub_1',
      customerId: 'cus_1',
      status: 'active',
      priceId: 'price_1',
      productId: 'prod_1',
      currency: 'usd',
      currentPeriodStart: new Date(1764720118 * 1000),
      currentPeriodEnd: new Date(1767398518 * 1000),
      cancelAtPeriodEnd: false,
      trialEnd: new Date(1764720118 * 1000),
      metadata: { userId: 'u', planId: 'p' },
    });
    const legacy = normalizeSubscription(loadFixture('customer.subscription.updated.legacy', vars).data.object as Stripe.Subscription);
    expect(legacy).toMatchObject({ status: 'past_due', currentPeriodEnd: new Date(1767398518 * 1000) });

    const unknown = loadFixture('customer.subscription.updated', vars).data.object;
    unknown.status = 'some_future_status';
    expect(normalizeSubscription(unknown).status).toBe('incomplete'); // never grants access
  });

  it('finds the subscription of an invoice in both API shapes', () => {
    const paid = loadFixture('invoice.paid', vars).data.object as Stripe.Invoice;
    expect(invoiceSubscriptionId(paid)).toBe('sub_1');
    expect(invoiceSubscriptionId(loadFixture('invoice.payment_failed.legacy', vars).data.object)).toBe('sub_1');
    expect(normalizeInvoice(paid)).toMatchObject({ id: 'in_1SZkQ2LkdIwHu7ixR5s6t7u8', amountCents: 1399, status: 'paid', number: '8F3C2A1B-0002' });
  });
});
