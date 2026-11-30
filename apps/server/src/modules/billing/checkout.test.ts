import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, plans, subscriptions, users } from '../../db/schema';
import { billingOf, createPaidPlan, postWebhook, subscribeThroughStripe, subscriptionEvent, useFakeStripe } from './test-support';

describe('billing: checkout & current subscription', () => {
  let t: TestContext;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    billingOf(t).setGatewayFactory(null);
  });

  const checkout = (token: string, planId: unknown) =>
    t.app.inject({ method: 'POST', url: '/api/v1/billing/checkout', headers: t.bearer(token), payload: { planId } });

  it('requires an account token and a valid body', async () => {
    const plan = await t.createPlan({ slug: 'free' });
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/billing/checkout', payload: { planId: plan.id } })).statusCode).toBe(401);
    const { accountToken } = await t.createUser({ plan: null });
    const bad = await checkout(accountToken, 'nope');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('validation_failed');
  });

  it('GET /billing/subscription returns null without a subscription and requires auth', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription' })).statusCode).toBe(401);
    const { accountToken } = await t.createUser({ plan: null });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(accountToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toBeNull();
  });

  it('activates free plans immediately', async () => {
    const free = await t.createPlan({ slug: 'free-tier', name: 'Free', priceCents: 0, maxQuality: '480p', maxStreams: 1 });
    const { user, accountToken } = await t.createUser({ plan: null });
    expect((await t.app.services.entitlements.getForUser(user.id)).active).toBe(false);

    const res = await checkout(accountToken, free.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ url: 'http://localhost:8080/account?subscribed=1' });

    const ent = await t.app.services.entitlements.getForUser(user.id);
    expect(ent).toMatchObject({ active: true, planId: free.id, maxQuality: '480p' });
    const summary = (await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(accountToken) })).json();
    expect(summary).toMatchObject({ provider: 'free', status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false, plan: { id: free.id, slug: 'free-tier' } });

    // Checking out the same free plan again is a no-op, not a duplicate subscription.
    expect((await checkout(accountToken, free.id)).statusCode).toBe(200);
    expect(await t.db.select().from(subscriptions).where(eq(subscriptions.userId, user.id))).toHaveLength(1);
  });

  it('refuses paid plans with 503 billing_not_configured while Stripe keys are missing', async () => {
    await useFakeStripe(t, { configured: false });
    const plan = await createPaidPlan(t);
    const { accountToken } = await t.createUser({ plan: null });
    const res = await checkout(accountToken, plan.id);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('billing_not_configured');
  });

  it('creates a Stripe customer, syncs the plan and returns a Checkout URL', async () => {
    const fake = await useFakeStripe(t);
    const plan = await createPaidPlan(t, { slug: 'standard-paid', name: 'Standard', trialDays: 7 });
    const { user, accountToken } = await t.createUser({ plan: null });

    const res = await checkout(accountToken, plan.id);
    expect(res.statusCode).toBe(200);
    const { url } = res.json();
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.com\//);

    const [stored] = await t.db.select().from(users).where(eq(users.id, user.id));
    expect(stored!.stripeCustomerId).toMatch(/^cus_/);
    expect(fake.customers.get(stored!.stripeCustomerId!)).toMatchObject({ email: user.email, metadata: { userId: user.id } });

    const [synced] = await t.db.select().from(plans).where(eq(plans.id, plan.id));
    expect(synced!.stripePriceId).toMatch(/^price_/);
    expect(fake.prices.get(synced!.stripePriceId!)).toMatchObject({ unit_amount: 1399, currency: 'usd', interval: 'month' });

    const session = [...fake.checkoutSessions.values()][0]!;
    expect(session).toMatchObject({
      url,
      customerId: stored!.stripeCustomerId,
      priceId: synced!.stripePriceId,
      clientReferenceId: user.id,
      metadata: { userId: user.id, planId: plan.id },
      trialPeriodDays: 7,
      successUrl: 'http://localhost:8080/account?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'http://localhost:8080/plans?checkout=canceled',
    });

    // A second attempt (e.g. the user closed the Checkout tab) reuses the customer and the price.
    expect((await checkout(accountToken, plan.id)).statusCode).toBe(200);
    expect(fake.callsOf('createCustomer')).toHaveLength(1);
    expect(fake.callsOf('createPrice')).toHaveLength(1);
  });

  it('Stripe Tax is off by default and switched on by the billing.automaticTax setting', async () => {
    const fake = await useFakeStripe(t);
    const plan = await createPaidPlan(t);
    const first = await t.createUser({ plan: null });
    expect((await checkout(first.accountToken, plan.id)).statusCode).toBe(200);
    expect(fake.callsOf('createCheckoutSession')[0]![0]).toMatchObject({ automaticTax: false });

    const owner = await t.createUser({ role: 'owner' });
    const patch = await t.app.inject({ method: 'PATCH', url: '/api/v1/admin/settings', headers: t.bearer(owner.token), payload: { 'billing.automaticTax': true } });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json().values['billing.automaticTax']).toBe(true);

    const second = await t.createUser({ plan: null });
    expect((await checkout(second.accountToken, plan.id)).statusCode).toBe(200);
    expect(fake.callsOf('createCheckoutSession')[1]![0]).toMatchObject({ automaticTax: true, customerId: expect.stringMatching(/^cus_/) });
    // Not a public setting: clients never see it.
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/system/info' })).body).not.toContain('automaticTax');
  });

  it('a Stripe Tax refusal (not set up in the Stripe account) is a 502 payment_provider_error', async () => {
    const fake = await useFakeStripe(t);
    await t.app.services.settings.set('billing.automaticTax', true);
    const plan = await createPaidPlan(t);
    const { accountToken } = await t.createUser({ plan: null });
    fake.failNext('createCheckoutSession', Object.assign(new Error('Stripe Tax has not been activated on your account.'), { type: 'StripeInvalidRequestError', statusCode: 400 }));
    const res = await checkout(accountToken, plan.id);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('payment_provider_error');
  });

  it('only offers the trial on the first paid subscription', async () => {
    const fake = await useFakeStripe(t);
    const plan = await createPaidPlan(t, { trialDays: 14 });
    const { user, accountToken } = await t.createUser({ plan: null });
    await t.db
      .insert(subscriptions)
      .values({ userId: user.id, planId: plan.id, provider: 'stripe', status: 'canceled', stripeSubscriptionId: 'sub_old' });
    expect((await checkout(accountToken, plan.id)).statusCode).toBe(200);
    expect([...fake.checkoutSessions.values()][0]!.trialPeriodDays).toBeUndefined();
  });

  it('one free trial per card: a new account paying with a card that already had a trial loses it (billing-3)', async () => {
    const fake = await useFakeStripe(t);
    vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
    const plan = await createPaidPlan(t, { slug: 'trial-plan', trialDays: 7 });
    const first = await t.createUser({ plan: null });
    const second = await t.createUser({ plan: null });
    const other = await t.createUser({ plan: null });
    const stripeRowOf = async (userId: string) =>
      (await t.db.select().from(subscriptions).where(eq(subscriptions.userId, userId))).find((r) => r.provider === 'stripe');

    const a = await subscribeThroughStripe(t, fake, first, plan.id, { cardFingerprint: 'fp_same_card' });
    expect(await stripeRowOf(first.user.id)).toMatchObject({ status: 'trialing' });

    // Same card, new account: Checkout still offered the trial (the card is unknown until paid) …
    const b = await subscribeThroughStripe(t, fake, second, plan.id, { cardFingerprint: 'fp_same_card' });
    expect([...fake.checkoutSessions.values()].at(-1)!.trialPeriodDays).toBe(7);
    // … but the trial is canceled as soon as Stripe reports the subscription, and flagged for the admin.
    expect(fake.rawSubscription(b.subscriptionId).status).toBe('canceled');
    expect(await stripeRowOf(second.user.id)).toMatchObject({ status: 'canceled' });
    expect((await t.app.services.entitlements.getForUser(second.user.id)).active).toBe(false);
    const [finding] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'billing.trial_reused'));
    expect(finding).toMatchObject({ targetId: second.user.id });
    expect(JSON.parse(finding!.meta!)).toMatchObject({ stripeSubscriptionId: b.subscriptionId, firstTrialUserId: first.user.id });
    // The first account keeps its trial; subscribing again from the second account starts without one.
    expect(fake.rawSubscription(a.subscriptionId).status).toBe('trialing');
    expect((await checkout(second.accountToken, plan.id)).statusCode).toBe(200);
    expect([...fake.checkoutSessions.values()].at(-1)!.trialPeriodDays).toBeUndefined();

    // Another card is another trial; later events of a vetted trial cost no further lookups.
    const c = await subscribeThroughStripe(t, fake, other, plan.id, { cardFingerprint: 'fp_other_card' });
    expect(await stripeRowOf(other.user.id)).toMatchObject({ status: 'trialing' });
    const lookups = fake.callsOf('paymentMethodFingerprint').length;
    await postWebhook(t, subscriptionEvent('customer.subscription.updated', fake.rawSubscription(c.subscriptionId)));
    expect(fake.callsOf('paymentMethodFingerprint')).toHaveLength(lookups);
    expect(fake.rawSubscription(c.subscriptionId).status).toBe('trialing');
  });

  it('409 when the account already has an entitled or Stripe subscription', async () => {
    await useFakeStripe(t);
    const plan = await createPaidPlan(t);
    const manual = await t.createUser({ plan: 'standard' }); // active manual grant
    const res = await checkout(manual.accountToken, plan.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('conflict');

    const unpaid = await t.createUser({ plan: null });
    await t.db
      .insert(subscriptions)
      .values({ userId: unpaid.user.id, planId: plan.id, provider: 'stripe', status: 'unpaid', stripeSubscriptionId: 'sub_unpaid' });
    expect((await checkout(unpaid.accountToken, plan.id)).statusCode).toBe(409);

    // An expired complimentary grant does not block buying.
    const expired = await t.createUser({ plan: null });
    await t.db.insert(subscriptions).values({
      userId: expired.user.id,
      planId: plan.id,
      provider: 'manual',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() - 1000),
    });
    expect((await checkout(expired.accountToken, plan.id)).statusCode).toBe(200);
  });

  it('a free subscription does not block upgrading to a paid plan', async () => {
    await useFakeStripe(t);
    const free = await t.createPlan({ slug: 'free', priceCents: 0 });
    const paid = await createPaidPlan(t);
    const { accountToken } = await t.createUser({ plan: null });
    expect((await checkout(accountToken, free.id)).statusCode).toBe(200);
    const res = await checkout(accountToken, paid.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toMatch(/checkout\.stripe\.com/);
  });

  it('404 for unknown or inactive plans', async () => {
    const inactive = await t.createPlan({ slug: 'gone', isActive: false });
    const { accountToken } = await t.createUser({ plan: null });
    expect((await checkout(accountToken, inactive.id)).statusCode).toBe(404);
    expect((await checkout(accountToken, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('recovers from Stripe ids that no longer exist (e.g. switched from test to live keys)', async () => {
    const fake = await useFakeStripe(t);
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_from_test_mode', stripePriceId: 'price_from_test_mode' });
    const { user, accountToken } = await t.createUser({ plan: null });
    await t.db.update(users).set({ stripeCustomerId: 'cus_from_test_mode' }).where(eq(users.id, user.id));

    // The stale customer is recreated, then the stale price is re-synced — all within one request.
    const res = await checkout(accountToken, plan.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(fake.callsOf('createCheckoutSession')).toHaveLength(3);
    const [stored] = await t.db.select().from(users).where(eq(users.id, user.id));
    expect(fake.customers.has(stored!.stripeCustomerId!)).toBe(true);
    const [synced] = await t.db.select().from(plans).where(eq(plans.id, plan.id));
    expect(fake.prices.has(synced!.stripePriceId!)).toBe(true);
  });

  it('maps Stripe outages to 502 payment_provider_error', async () => {
    const fake = await useFakeStripe(t);
    const plan = await createPaidPlan(t);
    const { accountToken } = await t.createUser({ plan: null });
    fake.failNext('createCheckoutSession');
    const res = await checkout(accountToken, plan.id);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('payment_provider_error');
  });
});
