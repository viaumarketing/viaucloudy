import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, stripeEvents, subscriptions, users } from '../../db/schema';
import { FakeStripeGateway } from './fake-gateway';
import {
  createPaidPlan,
  loadFixture,
  newEventId,
  postWebhook,
  subscribeThroughStripe,
  subscriptionEvent,
  useFakeStripe,
  WEBHOOK_SECRET,
} from './test-support';

describe('billing: Stripe webhooks', () => {
  let t: TestContext;
  let fake: FakeStripeGateway;
  let user: TestUser;
  let stopSessions: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    fake = await useFakeStripe(t);
    user = await t.createUser({ plan: null });
    stopSessions = vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
  });

  const subRow = async (stripeId: string) =>
    (await t.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, stripeId)))[0];
  const summary = async () =>
    (await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(user.accountToken) })).json();

  describe('verification', () => {
    it('503 when the webhook secret is not configured', async () => {
      await t.app.services.settings.set('billing.stripeWebhookSecret', '');
      const res = await postWebhook(t, loadFixture('payment_intent.succeeded', { EVENT_ID: newEventId() }));
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('billing_not_configured');
    });

    it('400 for missing, forged or stale signatures and for tampered payloads', async () => {
      const event = loadFixture('payment_intent.succeeded', { EVENT_ID: newEventId(), CUSTOMER_ID: 'cus_x' });
      const missing = await postWebhook(t, event, { signature: null });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().error.code).toBe('invalid_signature');

      const forged = await postWebhook(t, event, { secret: 'whsec_someone_else' });
      expect(forged.statusCode).toBe(400);
      expect(forged.json().error.code).toBe('invalid_signature');

      const garbage = await postWebhook(t, event, { signature: 't=123,v1=deadbeef' });
      expect(garbage.statusCode).toBe(400);

      const payload = JSON.stringify(event);
      const signature = FakeStripeGateway.signPayload(payload, WEBHOOK_SECRET);
      const tampered = await postWebhook(t, null, { payload: payload.replace('1399', '1'), signature });
      expect(tampered.statusCode).toBe(400);

      // Nothing was recorded.
      expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
    });

    it('only the webhook route receives the raw body (JSON parsing elsewhere is unaffected)', async () => {
      const plan = await t.createPlan({ slug: 'free' });
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/v1/billing/checkout',
        headers: t.bearer(user.accountToken),
        payload: { planId: plan.id },
      });
      expect(res.statusCode).toBe(200);
    });
  });

  it('acknowledges unhandled event types', async () => {
    const res = await postWebhook(t, loadFixture('payment_intent.succeeded', { EVENT_ID: newEventId(), CUSTOMER_ID: 'cus_x' }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, ignored: true });
  });

  it('checkout.session.completed creates the subscription, links the customer and grants access', async () => {
    const plan = await createPaidPlan(t, { trialDays: 7 });
    // A free plan held before upgrading is superseded by the paid subscription.
    const free = await t.createPlan({ slug: 'free', priceCents: 0 });
    await t.db.insert(subscriptions).values({ userId: user.user.id, planId: free.id, provider: 'free', status: 'active' });

    const { subscriptionId, customerId } = await subscribeThroughStripe(t, fake, user, plan.id);

    const row = await subRow(subscriptionId);
    expect(row).toMatchObject({ userId: user.user.id, planId: plan.id, provider: 'stripe', status: 'trialing', cancelAtPeriodEnd: false });
    expect(row!.trialEnd!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(row!.currentPeriodEnd!.getTime()).toBe(row!.trialEnd!.getTime());
    const [u] = await t.db.select().from(users).where(eq(users.id, user.user.id));
    expect(u!.stripeCustomerId).toBe(customerId);

    const ent = await t.app.services.entitlements.getForUser(user.user.id);
    expect(ent).toMatchObject({ active: true, planId: plan.id, subscriptionStatus: 'trialing' });
    const freeRows = await t.db.select().from(subscriptions).where(eq(subscriptions.provider, 'free'));
    expect(freeRows[0]!.status).toBe('canceled');
    expect(await summary()).toMatchObject({ provider: 'stripe', status: 'trialing', plan: { id: plan.id } });
  });

  it('flags a second paid subscription (two Checkout tabs completed) for the admin', async () => {
    const plan = await createPaidPlan(t);
    const first = await subscribeThroughStripe(t, fake, user, plan.id);
    // Simulate a second Checkout Session that was opened before the first one completed.
    const session = [...fake.checkoutSessions.values()].at(-1)!;
    const { subscription, session: completed } = fake.completeCheckout(session.id);
    const event = loadFixture('checkout.session.completed', {
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      CUSTOMER_ID: session.customerId,
      SUBSCRIPTION_ID: subscription.id,
      SESSION_ID: session.id,
    });
    event.id = newEventId();
    Object.assign(event.data.object, completed);
    expect((await postWebhook(t, event)).statusCode).toBe(200);

    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'billing.duplicate_subscription'));
    expect(entry).toMatchObject({ targetType: 'user', targetId: user.user.id });
    expect(JSON.parse(entry!.meta!).stripeSubscriptionIds).toEqual(expect.arrayContaining([first.subscriptionId, subscription.id]));
  });

  it('is idempotent: duplicate deliveries are acknowledged but processed once', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_std', stripePriceId: 'price_std' });
    const raw = loadFixture('customer.subscription.created', {
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      CUSTOMER_ID: 'cus_dup',
      SUBSCRIPTION_ID: 'sub_dup',
      PRICE_ID: 'price_std',
      PRODUCT_ID: 'prod_std',
    }).data.object;
    fake.putSubscription(raw);
    const event = subscriptionEvent('customer.subscription.created', raw);

    const first = await postWebhook(t, event);
    expect(first.json()).toEqual({ received: true });
    const second = await postWebhook(t, event);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ received: true, duplicate: true });

    expect(fake.callsOf('retrieveSubscription')).toHaveLength(1);
    expect(await t.db.select().from(stripeEvents)).toEqual([expect.objectContaining({ id: event.id, type: 'customer.subscription.created' })]);
    expect(await t.db.select().from(subscriptions).where(eq(subscriptions.userId, user.user.id))).toHaveLength(1);
  });

  it('rolls back failed deliveries so Stripe retries are processed', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_r', stripePriceId: 'price_r' });
    const raw = loadFixture('customer.subscription.created', {
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      CUSTOMER_ID: 'cus_r',
      SUBSCRIPTION_ID: 'sub_retry',
      PRICE_ID: 'price_r',
      PRODUCT_ID: 'prod_r',
    }).data.object;
    fake.putSubscription(raw);
    const event = subscriptionEvent('customer.subscription.created', raw);

    fake.failNext('retrieveSubscription');
    const failed = await postWebhook(t, event);
    expect(failed.statusCode).toBe(500);
    expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
    expect(await subRow('sub_retry')).toBeUndefined();

    const retried = await postWebhook(t, event);
    expect(retried.json()).toEqual({ received: true });
    expect(await subRow('sub_retry')).toMatchObject({ status: 'trialing' });
  });

  it('full lifecycle trialing → active → past_due → canceled keeps entitlements in sync', async () => {
    const plan = await createPaidPlan(t, { trialDays: 7 });
    const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);
    expect((await t.app.services.entitlements.getForUser(user.user.id)).subscriptionStatus).toBe('trialing');

    // Trial converts: Stripe charges the first invoice and moves the subscription to active.
    const periodStart = Math.floor(Date.now() / 1000) + 7 * 86_400;
    const raw = fake.rawSubscription(subscriptionId);
    raw.items.data[0]!.current_period_start = periodStart;
    raw.items.data[0]!.current_period_end = periodStart + 30 * 86_400;
    fake.putSubscription({ ...raw, status: 'active' });
    let res = await postWebhook(t, subscriptionEvent('customer.subscription.updated', fake.rawSubscription(subscriptionId), { status: 'trialing' }));
    expect(res.json()).toEqual({ received: true });
    expect(await subRow(subscriptionId)).toMatchObject({ status: 'active', currentPeriodStart: new Date(periodStart * 1000) });
    expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ active: true, subscriptionStatus: 'active' });

    // Renewal payment fails (legacy-shaped invoice event) → past_due, still entitled while Stripe retries.
    fake.patchSubscription(subscriptionId, { status: 'past_due' });
    const failedInvoice = loadFixture('invoice.payment_failed.legacy', {
      EVENT_ID: newEventId(),
      SUBSCRIPTION_ID: subscriptionId,
      CUSTOMER_ID: 'cus_irrelevant',
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      PRICE_ID: 'price_x',
      PRODUCT_ID: 'prod_x',
    });
    res = await postWebhook(t, failedInvoice);
    expect(res.json()).toEqual({ received: true });
    expect(await subRow(subscriptionId)).toMatchObject({ status: 'past_due' });
    expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ active: true, subscriptionStatus: 'past_due' });
    expect(stopSessions).not.toHaveBeenCalled();

    // Retries exhausted → Stripe cancels the subscription.
    const canceled = fake.patchSubscription(subscriptionId, { status: 'canceled', canceled_at: Math.floor(Date.now() / 1000), ended_at: Math.floor(Date.now() / 1000) });
    res = await postWebhook(t, subscriptionEvent('customer.subscription.deleted', canceled));
    expect(res.json()).toEqual({ received: true });
    expect(await subRow(subscriptionId)).toMatchObject({ status: 'canceled' });
    expect((await subRow(subscriptionId))!.canceledAt).toBeInstanceOf(Date);
    expect((await t.app.services.entitlements.getForUser(user.user.id)).active).toBe(false);
    expect(stopSessions).toHaveBeenCalledWith(user.user.id, 'subscription_ended');
    expect(await summary()).toBeNull();
  });

  it('applies Stripe’s current state when events arrive out of order', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_o', stripePriceId: 'price_o' });
    const vars = { USER_ID: user.user.id, PLAN_ID: plan.id, CUSTOMER_ID: 'cus_o', SUBSCRIPTION_ID: 'sub_ooo', PRICE_ID: 'price_o', PRODUCT_ID: 'prod_o' };
    const latest = loadFixture('customer.subscription.updated', vars).data.object; // active
    const stale = loadFixture('customer.subscription.created', vars).data.object; // trialing snapshot
    fake.putSubscription(latest);
    await postWebhook(t, subscriptionEvent('customer.subscription.updated', latest));
    // The older "created" event is delivered last — it must not regress the status.
    await postWebhook(t, subscriptionEvent('customer.subscription.created', stale));
    expect(await subRow('sub_ooo')).toMatchObject({ status: 'active' });
  });

  it('reads billing periods from items (current API) and from the subscription (legacy API)', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_l', stripePriceId: 'price_l' });
    const vars = { USER_ID: user.user.id, PLAN_ID: plan.id, CUSTOMER_ID: 'cus_l', SUBSCRIPTION_ID: 'sub_legacy', PRICE_ID: 'price_l', PRODUCT_ID: 'prod_l' };
    const legacy = loadFixture('customer.subscription.updated.legacy', vars);
    legacy.id = newEventId();
    fake.putSubscription(legacy.data.object);
    expect((await postWebhook(t, legacy)).json()).toEqual({ received: true });
    const row = await subRow('sub_legacy');
    expect(row).toMatchObject({ status: 'past_due', currentPeriodStart: new Date(1764720118 * 1000), currentPeriodEnd: new Date(1767398518 * 1000) });

    const current = loadFixture('customer.subscription.updated', { ...vars, SUBSCRIPTION_ID: 'sub_current', EVENT_ID: newEventId() });
    fake.putSubscription(current.data.object);
    await postWebhook(t, current);
    expect(await subRow('sub_current')).toMatchObject({ status: 'active', currentPeriodEnd: new Date(1767398518 * 1000) });
  });

  it('maps plans by price id, then product id (grandfathered prices), then metadata', async () => {
    const plan = await createPaidPlan(t, { slug: 'std', stripeProductId: 'prod_std', stripePriceId: 'price_std_v2' });
    const other = await createPaidPlan(t, { slug: 'other' });
    const base = { USER_ID: user.user.id, CUSTOMER_ID: 'cus_m', PRODUCT_ID: 'prod_std' };

    // Old (retired) price of the same product → still the "std" plan even though metadata says otherwise.
    const grandfathered = loadFixture('customer.subscription.updated', { ...base, SUBSCRIPTION_ID: 'sub_m1', PRICE_ID: 'price_std_v1', PLAN_ID: other.id }).data.object;
    fake.putSubscription(grandfathered);
    await postWebhook(t, subscriptionEvent('customer.subscription.updated', grandfathered));
    expect(await subRow('sub_m1')).toMatchObject({ planId: plan.id });

    // Unknown price and product (e.g. created in the Stripe dashboard) → metadata.planId.
    const viaMetadata = loadFixture('customer.subscription.updated', {
      ...base,
      SUBSCRIPTION_ID: 'sub_m2',
      PRICE_ID: 'price_dashboard',
      PRODUCT_ID: 'prod_dashboard',
      PLAN_ID: other.id,
    }).data.object;
    fake.putSubscription(viaMetadata);
    await postWebhook(t, subscriptionEvent('customer.subscription.updated', viaMetadata));
    expect(await subRow('sub_m2')).toMatchObject({ planId: other.id });
  });

  it('resolves the user through the Stripe customer id when metadata is missing; unknown customers are skipped', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_c', stripePriceId: 'price_c' });
    await t.db.update(users).set({ stripeCustomerId: 'cus_known' }).where(eq(users.id, user.user.id));
    const vars = { PLAN_ID: plan.id, PRICE_ID: 'price_c', PRODUCT_ID: 'prod_c' };

    const known = loadFixture('customer.subscription.created', { ...vars, USER_ID: 'not-a-uuid', CUSTOMER_ID: 'cus_known', SUBSCRIPTION_ID: 'sub_c1' }).data.object;
    fake.putSubscription(known);
    expect((await postWebhook(t, subscriptionEvent('customer.subscription.created', known))).statusCode).toBe(200);
    expect(await subRow('sub_c1')).toMatchObject({ userId: user.user.id });

    const stranger = loadFixture('customer.subscription.created', {
      ...vars,
      USER_ID: '00000000-0000-4000-8000-000000000000',
      CUSTOMER_ID: 'cus_stranger',
      SUBSCRIPTION_ID: 'sub_c2',
    }).data.object;
    fake.putSubscription(stranger);
    const res = await postWebhook(t, subscriptionEvent('customer.subscription.created', stranger));
    expect(res.statusCode).toBe(200);
    expect(await subRow('sub_c2')).toBeUndefined();
  });

  it('invoice.paid refreshes the subscription from Stripe; one-off invoices are ignored', async () => {
    const plan = await createPaidPlan(t, { trialDays: 0 });
    const { subscriptionId, customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
    const nextEnd = Math.floor(Date.now() / 1000) + 60 * 86_400;
    const raw = fake.rawSubscription(subscriptionId);
    raw.items.data[0]!.current_period_end = nextEnd;
    fake.putSubscription(raw);

    const paid = loadFixture('invoice.paid', {
      EVENT_ID: newEventId(),
      SUBSCRIPTION_ID: subscriptionId,
      CUSTOMER_ID: customerId,
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      PRICE_ID: 'price_x',
      PRODUCT_ID: 'prod_x',
    });
    expect((await postWebhook(t, paid)).json()).toEqual({ received: true });
    expect((await subRow(subscriptionId))!.currentPeriodEnd).toEqual(new Date(nextEnd * 1000));

    const oneOff = loadFixture('invoice.paid', { EVENT_ID: newEventId(), CUSTOMER_ID: customerId, USER_ID: user.user.id, PLAN_ID: plan.id, PRICE_ID: 'p', PRODUCT_ID: 'p', SUBSCRIPTION_ID: 'x' });
    oneOff.data.object.parent = null;
    expect((await postWebhook(t, oneOff)).json()).toEqual({ received: true, ignored: true });
  });

  it('ignores completed checkout sessions that are not subscriptions', async () => {
    const event = loadFixture('checkout.session.completed', {
      EVENT_ID: newEventId(),
      USER_ID: user.user.id,
      PLAN_ID: '00000000-0000-4000-8000-000000000000',
      CUSTOMER_ID: 'cus_p',
      SESSION_ID: 'cs_test_payment',
      SUBSCRIPTION_ID: 'x',
    });
    event.data.object.mode = 'payment';
    event.data.object.subscription = null;
    expect((await postWebhook(t, event)).json()).toEqual({ received: true, ignored: true });
  });

  it('keeps Stripe customer ids unique across users', async () => {
    const plan = await createPaidPlan(t, { stripeProductId: 'prod_u', stripePriceId: 'price_u' });
    const other = await t.createUser({ plan: null });
    await t.db.update(users).set({ stripeCustomerId: 'cus_shared' }).where(eq(users.id, other.user.id));
    const raw = loadFixture('customer.subscription.created', {
      USER_ID: user.user.id,
      PLAN_ID: plan.id,
      CUSTOMER_ID: 'cus_shared',
      SUBSCRIPTION_ID: 'sub_u',
      PRICE_ID: 'price_u',
      PRODUCT_ID: 'prod_u',
    }).data.object;
    fake.putSubscription(raw);
    expect((await postWebhook(t, subscriptionEvent('customer.subscription.created', raw))).statusCode).toBe(200);
    const [u] = await t.db.select().from(users).where(eq(users.id, user.user.id));
    expect(u!.stripeCustomerId).toBeNull();
    expect(await subRow('sub_u')).toMatchObject({ userId: user.user.id });
  });
});
