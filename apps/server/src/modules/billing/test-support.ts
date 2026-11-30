/**
 * Helpers for the billing module's tests (not imported by production code). Fixtures are realistic Stripe
 * JSON payloads under test/fixtures/billing with `{{PLACEHOLDER}}` ids filled in per test.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type Stripe from 'stripe';
import { expect } from 'vitest';
import type { TestContext, TestUser } from '../../../test/helpers';
import { plans } from '../../db/schema';
import { FakeStripeGateway } from './fake-gateway';
import type { BillingModuleService } from './service';

export const STRIPE_SECRET_KEY = 'sk_test_51ViauCloudyFakeKey';
export const WEBHOOK_SECRET = 'whsec_viaucloudy_test_secret';

const FIXTURE_DIR = fileURLToPath(new URL('../../../test/fixtures/billing/', import.meta.url));

/** Parsed fixture JSON (deliberately loose: tests patch arbitrary Stripe fields). */
export type Json = any; // eslint-disable-line

export function loadFixture(name: string, vars: Record<string, string> = {}): Json {
  let text = readFileSync(`${FIXTURE_DIR}${name}.json`, 'utf8');
  for (const [key, value] of Object.entries(vars)) text = text.replaceAll(`{{${key}}}`, value);
  return JSON.parse(text);
}

let seq = 0;
export const newEventId = (): string => `evt_test_${Date.now().toString(36)}${String(++seq).padStart(5, '0')}`;

export const billingOf = (t: TestContext): BillingModuleService => t.app.services.billing as BillingModuleService;

/** Injects a FakeStripeGateway; unless `configured: false`, also sets the Stripe keys so billing is "on". */
export async function useFakeStripe(t: TestContext, opts: { configured?: boolean } = {}): Promise<FakeStripeGateway> {
  const fake = new FakeStripeGateway();
  billingOf(t).setGatewayFactory(() => fake);
  if (opts.configured !== false) {
    await t.app.services.settings.set('billing.stripeSecretKey', STRIPE_SECRET_KEY);
    await t.app.services.settings.set('billing.stripeWebhookSecret', WEBHOOK_SECRET);
  }
  return fake;
}

export async function postWebhook(
  t: TestContext,
  event: Json,
  opts: { secret?: string; signature?: string | null; payload?: string } = {},
) {
  const payload = opts.payload ?? (typeof event === 'string' ? event : JSON.stringify(event));
  const signature =
    opts.signature === undefined ? FakeStripeGateway.signPayload(payload, opts.secret ?? WEBHOOK_SECRET) : opts.signature;
  return t.app.inject({
    method: 'POST',
    url: '/api/v1/billing/webhook',
    payload,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(signature ? { 'stripe-signature': signature } : {}) },
  });
}

type SubscriptionEventType = 'customer.subscription.created' | 'customer.subscription.updated' | 'customer.subscription.deleted';

/** A realistic subscription event envelope carrying `raw` (usually the fake's current state). */
export function subscriptionEvent(type: SubscriptionEventType, raw: Stripe.Subscription, previous?: Record<string, unknown>): Json {
  const event = loadFixture(type, {});
  event.id = newEventId();
  event.data.object = raw;
  if (previous) event.data.previous_attributes = previous;
  else delete event.data.previous_attributes;
  return event;
}

/** Inserts a paid plan (no Stripe ids yet). */
export async function createPaidPlan(t: TestContext, values: Partial<typeof plans.$inferInsert> = {}) {
  return t.createPlan({ priceCents: 1399, currency: 'usd', interval: 'month', ...values });
}

/**
 * Full paid sign-up: POST /billing/checkout → customer completes Stripe Checkout (fake) →
 * checkout.session.completed webhook. Returns the Stripe subscription id.
 */
export async function subscribeThroughStripe(
  t: TestContext,
  fake: FakeStripeGateway,
  user: TestUser,
  planId: string,
  opts: { cardFingerprint?: string } = {},
): Promise<{ subscriptionId: string; customerId: string }> {
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/v1/billing/checkout',
    headers: t.bearer(user.accountToken),
    payload: { planId },
  });
  expect(res.statusCode, res.body).toBe(200);
  const session = [...fake.checkoutSessions.values()].at(-1)!;
  expect(res.json().url).toBe(session.url);
  const { subscription, session: completed } = fake.completeCheckout(session.id, opts);
  const event = loadFixture('checkout.session.completed', {
    USER_ID: user.user.id,
    PLAN_ID: planId,
    CUSTOMER_ID: session.customerId,
    SUBSCRIPTION_ID: subscription.id,
    SESSION_ID: session.id,
  });
  event.id = newEventId();
  Object.assign(event.data.object, completed);
  const hook = await postWebhook(t, event);
  expect(hook.statusCode, hook.body).toBe(200);
  return { subscriptionId: subscription.id, customerId: session.customerId };
}
