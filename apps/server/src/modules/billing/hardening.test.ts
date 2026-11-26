import { and, eq } from 'drizzle-orm';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, stripeEvents, subscriptions, users } from '../../db/schema';
import type { FakeStripeGateway } from './fake-gateway';
import { BILLING_JOBS, MISSING_AT_STRIPE_NOTE } from './service';
import { createPaidPlan, loadFixture, newEventId, postWebhook, subscribeThroughStripe, subscriptionEvent, useFakeStripe } from './test-support';

/** Regression tests for concurrency, stale Stripe state and edge cases found in review. */
describe('billing: hardening', () => {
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

  const post = (path: string, payload: object = {}, token = user.accountToken) =>
    t.app.inject({ method: 'POST', url: `/api/v1/billing/${path}`, headers: t.bearer(token), payload });
  const current = async (token = user.accountToken) =>
    (await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(token) })).json();
  const rowsOf = (userId: string) => t.db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
  const stripeRow = async (id: string) => (await t.db.select().from(subscriptions).where(eq(subscriptions.stripeSubscriptionId, id)))[0];

  describe('concurrency', () => {
    it('parallel free checkouts start exactly one subscription', async () => {
      const free = await t.createPlan({ slug: 'free', priceCents: 0 });
      const results = await Promise.all(Array.from({ length: 10 }, () => post('checkout', { planId: free.id })));
      expect(results.every((r) => r.statusCode === 200)).toBe(true);
      const rows = await rowsOf(user.user.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ provider: 'free', status: 'active' });
    });

    it('parallel admin grants leave exactly one current manual subscription', async () => {
      const admin = await t.createUser({ role: 'admin', plan: null });
      const plans = await Promise.all(['a', 'b', 'c', 'd'].map((slug) => t.createPlan({ slug })));
      const results = await Promise.all(
        plans.map((p) =>
          t.app.inject({
            method: 'POST',
            url: `/api/v1/admin/users/${user.user.id}/subscription`,
            headers: t.bearer(admin.accountToken),
            payload: { planId: p.id },
          }),
        ),
      );
      expect(results.every((r) => r.statusCode === 200)).toBe(true);
      const live = (await rowsOf(user.user.id)).filter((r) => r.status === 'active');
      expect(live).toHaveLength(1);
      expect((await t.app.services.entitlements.getForUser(user.user.id)).planId).toBe(live[0]!.planId);
    });

    it('concurrent webhook deliveries for one subscription end on Stripe’s latest state', async () => {
      const plan = await createPaidPlan(t, { stripeProductId: 'prod_cc', stripePriceId: 'price_cc' });
      const vars = { USER_ID: user.user.id, PLAN_ID: plan.id, CUSTOMER_ID: 'cus_cc', SUBSCRIPTION_ID: 'sub_cc', PRICE_ID: 'price_cc', PRODUCT_ID: 'prod_cc' };
      const trialing = loadFixture('customer.subscription.created', vars).data.object as Stripe.Subscription;
      fake.putSubscription(trialing);

      // The first delivery reads Stripe (trialing) and is slow to finish; meanwhile Stripe moves to active and a
      // second delivery arrives. It must not commit before the first one — otherwise "trialing" would win.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const original = fake.retrieveSubscription.bind(fake);
      let first = true;
      vi.spyOn(fake, 'retrieveSubscription').mockImplementation(async (id: string) => {
        const state = await original(id);
        if (first) {
          first = false;
          await gate;
        }
        return state;
      });

      const slow = postWebhook(t, subscriptionEvent('customer.subscription.created', trialing));
      await vi.waitFor(() => expect(first).toBe(false));
      const active = fake.patchSubscription('sub_cc', { status: 'active', trial_end: null });
      const fast = postWebhook(t, subscriptionEvent('customer.subscription.updated', active, { status: 'trialing' }));
      await new Promise((r) => setTimeout(r, 100)); // give the second delivery every chance to overtake
      release();
      const [a, b] = await Promise.all([slow, fast]);
      expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
      expect(await stripeRow('sub_cc')).toMatchObject({ status: 'active' });
    });
  });

  describe('Stripe subscriptions unknown to Stripe', () => {
    it('ignores subscription events Stripe cannot confirm (no access from a stale snapshot)', async () => {
      const plan = await createPaidPlan(t, { stripeProductId: 'prod_x', stripePriceId: 'price_x' });
      const raw = loadFixture('customer.subscription.updated', {
        USER_ID: user.user.id,
        PLAN_ID: plan.id,
        CUSTOMER_ID: 'cus_x',
        SUBSCRIPTION_ID: 'sub_other_account',
        PRICE_ID: 'price_x',
        PRODUCT_ID: 'prod_x',
      }).data.object;
      // Not stored in the fake: Stripe (with the configured key) does not know this subscription.
      const res = await postWebhook(t, subscriptionEvent('customer.subscription.updated', raw));
      expect(res.json()).toEqual({ received: true, ignored: true });
      expect(await stripeRow('sub_other_account')).toBeUndefined();
      expect((await t.app.services.entitlements.getForUser(user.user.id)).active).toBe(false);
    });

    it('does not record event types it does not handle', async () => {
      const res = await postWebhook(t, loadFixture('payment_intent.succeeded', { EVENT_ID: newEventId(), CUSTOMER_ID: 'cus_x' }));
      expect(res.json()).toEqual({ received: true, ignored: true });
      expect(await t.db.select().from(stripeEvents)).toHaveLength(0);
    });

    it('reconcile ends mirrors Stripe no longer knows (keys switched) and restores them if they reappear', async () => {
      const plan = await createPaidPlan(t);
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const saved = fake.rawSubscription(subscriptionId);
      fake.subscriptions.delete(subscriptionId); // e.g. test-mode subscription after switching to live keys

      await t.jobs.run(BILLING_JOBS.reconcile, {});
      expect(await stripeRow(subscriptionId)).toMatchObject({ status: 'canceled', note: MISSING_AT_STRIPE_NOTE });
      expect((await t.app.services.entitlements.getForUser(user.user.id)).active).toBe(false);
      expect(stopSessions).toHaveBeenCalledWith(user.user.id, 'subscription_ended');
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'billing.reconcile_missing'))).toHaveLength(1);

      // Still unknown: nothing changes.
      await t.jobs.run(BILLING_JOBS.reconcile, {});
      expect(await stripeRow(subscriptionId)).toMatchObject({ status: 'canceled' });

      // The key was only wrong temporarily: Stripe knows the subscription again → restored.
      fake.putSubscription(saved);
      await t.jobs.run(BILLING_JOBS.reconcile, {});
      expect(await stripeRow(subscriptionId)).toMatchObject({ status: 'active', note: null });
      expect((await t.app.services.entitlements.getForUser(user.user.id)).active).toBe(true);
    });

    it('reconcile does not resurrect subscriptions that genuinely ended', async () => {
      const plan = await createPaidPlan(t);
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const ended = fake.patchSubscription(subscriptionId, { status: 'canceled', canceled_at: Math.floor(Date.now() / 1000) });
      await postWebhook(t, subscriptionEvent('customer.subscription.deleted', ended));
      fake.retrieveSubscription = vi.fn(fake.retrieveSubscription.bind(fake));
      await t.jobs.run(BILLING_JOBS.reconcile, {});
      expect(fake.retrieveSubscription).not.toHaveBeenCalled();
    });
  });

  describe('current subscription', () => {
    it('treats an expired grant as ended before the expiry job runs', async () => {
      const plan = await t.createPlan({ slug: 'gift' });
      await t.db.insert(subscriptions).values({
        userId: user.user.id,
        planId: plan.id,
        provider: 'manual',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() - 60_000),
      });
      expect(await current()).toBeNull();
      expect((await post('cancel')).statusCode).toBe(404);
    });

    it('admin subscriber counts skip expired grants', async () => {
      const admin = await t.createUser({ role: 'admin', plan: null });
      const plan = await t.createPlan({ slug: 'gift' });
      const other = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values([
        { userId: user.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() - 60_000) },
        { userId: other.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000) },
      ]);
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans', headers: t.bearer(admin.accountToken) });
      expect(res.json().find((p: { id: string }) => p.id === plan.id).subscriberCount).toBe(1);
    });

    it('shows the subscription that grants access over a newer one that does not', async () => {
      const free = await t.createPlan({ slug: 'free', priceCents: 0 });
      const paid = await createPaidPlan(t);
      await post('checkout', { planId: free.id });
      // A paid attempt that is not active (e.g. 3-D Secure pending) is newer than the free subscription.
      await t.db.insert(subscriptions).values({
        userId: user.user.id,
        planId: paid.id,
        provider: 'stripe',
        status: 'incomplete',
        stripeSubscriptionId: 'sub_incomplete',
        createdAt: new Date(Date.now() + 1000),
      });
      expect(await current()).toMatchObject({ provider: 'free', plan: { id: free.id } });
      expect((await t.app.services.entitlements.getForUser(user.user.id)).planId).toBe(free.id);
    });
  });

  describe('plan changes and cancellation', () => {
    it('change-plan checks the currency the customer is actually billed in', async () => {
      const standard = await createPaidPlan(t, { slug: 'std', currency: 'usd' });
      const premiumUsd = await createPaidPlan(t, { slug: 'premium-usd', currency: 'usd', priceCents: 1999 });
      const premiumEur = await createPaidPlan(t, { slug: 'premium-eur', currency: 'eur', priceCents: 1899 });
      await subscribeThroughStripe(t, fake, user, standard.id);
      // The admin re-prices Standard in EUR; this subscriber stays on the original USD Price.
      const admin = await t.createUser({ role: 'admin', plan: null });
      const patched = await t.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/plans/${standard.id}`,
        headers: t.bearer(admin.accountToken),
        payload: { currency: 'eur' },
      });
      expect(patched.statusCode).toBe(200);

      expect((await post('change-plan', { planId: premiumEur.id })).statusCode).toBe(409);
      const ok = await post('change-plan', { planId: premiumUsd.id });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json().plan.id).toBe(premiumUsd.id);
    });

    it('a cancellation scheduled for a date (Dashboard / Billing Portal) shows as canceling and can be resumed', async () => {
      const plan = await createPaidPlan(t);
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const raw = fake.rawSubscription(subscriptionId);
      const scheduled = fake.patchSubscription(subscriptionId, { cancel_at: raw.items.data[0]!.current_period_end, cancel_at_period_end: false });
      await postWebhook(t, subscriptionEvent('customer.subscription.updated', scheduled));
      expect(await current()).toMatchObject({ status: 'active', cancelAtPeriodEnd: true });

      const resumed = await post('resume');
      expect(resumed.statusCode).toBe(200);
      expect(resumed.json()).toMatchObject({ cancelAtPeriodEnd: false });
      expect(fake.rawSubscription(subscriptionId)).toMatchObject({ cancel_at: null, cancel_at_period_end: false });
    });

    it('portal answers 409 (not 502) when the stored customer no longer exists at Stripe', async () => {
      await t.db.update(users).set({ stripeCustomerId: 'cus_from_test_mode' }).where(eq(users.id, user.user.id));
      const res = await post('portal');
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('conflict');
    });
  });

  it('a paid attempt that never started does not use up the free trial', async () => {
    const plan = await createPaidPlan(t, { trialDays: 14 });
    await t.db.insert(subscriptions).values({
      userId: user.user.id,
      planId: plan.id,
      provider: 'stripe',
      status: 'incomplete_expired',
      stripeSubscriptionId: 'sub_never_started',
    });
    expect((await post('checkout', { planId: plan.id })).statusCode).toBe(200);
    expect([...fake.checkoutSessions.values()][0]!.trialPeriodDays).toBe(14);
  });

  it('a grant refuses to stack on a paid subscription that started while it was being made', async () => {
    const paid = await createPaidPlan(t);
    const comp = await t.createPlan({ slug: 'comp' });
    // Paid subscription exists but the pre-check is bypassed (simulates the webhook landing in between).
    const { subscriptionId } = await subscribeThroughStripe(t, fake, user, paid.id);
    const service = t.app.services.billing;
    const realLive = (service as unknown as { liveSubscriptions: (...a: unknown[]) => Promise<unknown[]> }).liveSubscriptions;
    let calls = 0;
    const spy = vi
      .spyOn(service as unknown as { liveSubscriptions: (...a: unknown[]) => Promise<unknown[]> }, 'liveSubscriptions')
      .mockImplementation(async function (this: unknown, ...args: unknown[]) {
        return calls++ === 0 ? [] : realLive.apply(this, args);
      });
    await expect(service.grantManualSubscription({ userId: user.user.id, planId: comp.id })).rejects.toMatchObject({ statusCode: 409 });
    spy.mockRestore();
    expect(await rowsOf(user.user.id)).toEqual([expect.objectContaining({ stripeSubscriptionId: subscriptionId, status: 'active' })]);
    expect(await t.db.select().from(subscriptions).where(and(eq(subscriptions.userId, user.user.id), eq(subscriptions.provider, 'manual')))).toHaveLength(0);
  });
});
