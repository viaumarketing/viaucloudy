import { eq } from 'drizzle-orm';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, stripeEvents, subscriptions, users } from '../../db/schema';
import type { FakeStripeGateway } from './fake-gateway';
import { BILLING_JOBS } from './service';
import { billingOf, createPaidPlan, loadFixture, subscribeThroughStripe, useFakeStripe } from './test-support';

describe('billing: manage subscription', () => {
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
  const stripeRow = async () =>
    (await t.db.select().from(subscriptions).where(eq(subscriptions.userId, user.user.id))).find((s) => s.provider === 'stripe')!;

  it('every endpoint requires an account token', async () => {
    for (const [method, url] of [
      ['POST', 'change-plan'],
      ['POST', 'cancel'],
      ['POST', 'resume'],
      ['POST', 'portal'],
      ['GET', 'invoices'],
    ] as const) {
      expect((await t.app.inject({ method, url: `/api/v1/billing/${url}` })).statusCode).toBe(401);
    }
  });

  it('404 when there is no subscription to change/cancel/resume', async () => {
    const plan = await createPaidPlan(t);
    expect((await post('change-plan', { planId: plan.id })).statusCode).toBe(404);
    expect((await post('cancel')).statusCode).toBe(404);
    expect((await post('resume')).statusCode).toBe(404);
  });

  describe('Stripe subscriptions', () => {
    it('change-plan swaps the Stripe price with proration and updates entitlements', async () => {
      const standard = await createPaidPlan(t, { slug: 'standard-p', maxQuality: '1080p', maxStreams: 2 });
      const premium = await createPaidPlan(t, { slug: 'premium-p', priceCents: 1999, maxQuality: '2160p', maxStreams: 4 });
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, standard.id);

      const res = await post('change-plan', { planId: premium.id });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ provider: 'stripe', status: 'active', plan: { id: premium.id, maxQuality: '2160p' } });

      const raw = fake.rawSubscription(subscriptionId);
      const premiumPriceId = raw.items.data[0]!.price.id;
      expect(fake.prices.get(premiumPriceId)!.unit_amount).toBe(1999);
      expect(raw.metadata).toMatchObject({ planId: premium.id, userId: user.user.id });
      expect(fake.callsOf('updateSubscription').at(-1)![1]).toMatchObject({ priceId: premiumPriceId });

      expect(await stripeRow()).toMatchObject({ planId: premium.id, stripeSubscriptionId: subscriptionId });
      expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ planId: premium.id, maxStreams: 4, maxQuality: '2160p' });

      // Same plan again is a no-op.
      const again = await post('change-plan', { planId: premium.id });
      expect(again.statusCode).toBe(200);
      expect(fake.callsOf('updateSubscription')).toHaveLength(1);
    });

    it('change-plan refuses free plans, other currencies, inactive plans and lapsed subscriptions', async () => {
      const standard = await createPaidPlan(t, { slug: 'std' });
      const free = await t.createPlan({ slug: 'free', priceCents: 0 });
      const euro = await createPaidPlan(t, { slug: 'euro', currency: 'eur' });
      const retired = await createPaidPlan(t, { slug: 'retired', isActive: false });
      await subscribeThroughStripe(t, fake, user, standard.id);

      expect((await post('change-plan', { planId: free.id })).statusCode).toBe(409);
      expect((await post('change-plan', { planId: euro.id })).statusCode).toBe(409);
      expect((await post('change-plan', { planId: retired.id })).statusCode).toBe(404);

      await t.db.update(subscriptions).set({ status: 'unpaid' }).where(eq(subscriptions.userId, user.user.id));
      const other = await createPaidPlan(t, { slug: 'other' });
      expect((await post('change-plan', { planId: other.id })).statusCode).toBe(409);
    });

    it('change-plan is refused while past due, with no call to Stripe (billing-1)', async () => {
      const basic = await createPaidPlan(t, { slug: 'basic-pd', maxQuality: '720p', maxStreams: 1 });
      const premium = await createPaidPlan(t, { slug: 'premium-pd', priceCents: 1999, maxQuality: '2160p', maxStreams: 4 });
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, basic.id);
      fake.patchSubscription(subscriptionId, { status: 'past_due' });
      await t.db.update(subscriptions).set({ status: 'past_due' }).where(eq(subscriptions.userId, user.user.id));
      const updatesBefore = fake.callsOf('updateSubscription').length;

      const res = await post('change-plan', { planId: premium.id });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('conflict');
      expect(fake.callsOf('updateSubscription')).toHaveLength(updatesBefore);
      expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ planId: basic.id, maxQuality: '720p' });
    });

    it('an upgrade whose payment is declined stays on the old plan and answers 402 (billing-1)', async () => {
      const basic = await createPaidPlan(t, { slug: 'basic-dec', maxQuality: '720p', maxStreams: 1 });
      const premium = await createPaidPlan(t, { slug: 'premium-dec', priceCents: 1999, maxQuality: '2160p', maxStreams: 4 });
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, basic.id);
      const basicPriceId = fake.rawSubscription(subscriptionId).items.data[0]!.price.id;

      fake.declineNextUpgradePayment();
      const res = await post('change-plan', { planId: premium.id });
      expect(res.statusCode).toBe(402);
      expect(res.json().error).toMatchObject({ code: 'payment_required', details: { planId: basic.id } });
      // Stripe keeps the change pending; nothing changed here.
      expect(fake.rawSubscription(subscriptionId).items.data[0]!.price.id).toBe(basicPriceId);
      expect(fake.rawSubscription(subscriptionId).metadata.planId).toBe(basic.id);
      expect(await stripeRow()).toMatchObject({ planId: basic.id, status: 'active' });
      expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ planId: basic.id, maxStreams: 1, maxQuality: '720p' });
      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorUserId, user.user.id))).map((a) => a.action);
      expect(actions).toContain('subscription.change_plan_payment_failed');
      expect(actions).not.toContain('subscription.change_plan');

      // Paid on the second try: the plan changes.
      const ok = await post('change-plan', { planId: premium.id });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ plan: { id: premium.id } });
    });

    it('change-plan during a free trial is refused: the trial belongs to its plan (billing-2)', async () => {
      const trialPlan = await createPaidPlan(t, { slug: 'basic-trial', trialDays: 7, maxQuality: '720p', maxStreams: 1 });
      const premium = await createPaidPlan(t, { slug: 'premium-notrial', priceCents: 1999, trialDays: 0, maxQuality: '2160p', maxStreams: 4 });
      await subscribeThroughStripe(t, fake, user, trialPlan.id);
      expect(await stripeRow()).toMatchObject({ status: 'trialing', planId: trialPlan.id });
      const updatesBefore = fake.callsOf('updateSubscription').length;

      const res = await post('change-plan', { planId: premium.id });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toMatch(/trial/);
      expect(fake.callsOf('updateSubscription')).toHaveLength(updatesBefore);
      expect(await t.app.services.entitlements.getForUser(user.user.id)).toMatchObject({ planId: trialPlan.id, maxQuality: '720p' });
    });

    it('cancel sets cancel_at_period_end (access continues) and resume undoes it', async () => {
      const plan = await createPaidPlan(t);
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);

      const canceled = await post('cancel');
      expect(canceled.statusCode).toBe(200);
      expect(canceled.json()).toMatchObject({ status: 'active', cancelAtPeriodEnd: true });
      expect(fake.rawSubscription(subscriptionId).cancel_at_period_end).toBe(true);
      expect((await t.app.services.entitlements.getForUser(user.user.id)).active).toBe(true);
      expect(stopSessions).not.toHaveBeenCalled();
      // Cancelling twice does not call Stripe again.
      expect((await post('cancel')).json().cancelAtPeriodEnd).toBe(true);
      expect(fake.callsOf('updateSubscription')).toHaveLength(1);

      const resumed = await post('resume');
      expect(resumed.statusCode).toBe(200);
      expect(resumed.json()).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
      expect(fake.rawSubscription(subscriptionId).cancel_at_period_end).toBe(false);
      expect((await stripeRow()).cancelAtPeriodEnd).toBe(false);

      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.actorUserId, user.user.id))).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['subscription.cancel', 'subscription.resume']));
    });

    it('surfaces Stripe outages as 502 without changing local state', async () => {
      const plan = await createPaidPlan(t);
      await subscribeThroughStripe(t, fake, user, plan.id);
      fake.failNext('updateSubscription');
      const res = await post('cancel');
      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('payment_provider_error');
      expect((await stripeRow()).cancelAtPeriodEnd).toBe(false);
    });

    it('portal returns a Billing Portal URL for the customer with return_url /account', async () => {
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const res = await post('portal');
      expect(res.statusCode).toBe(200);
      expect(res.json().url).toMatch(/^https:\/\/billing\.stripe\.com\//);
      expect(fake.callsOf('createPortalSession')[0]![0]).toEqual({ customerId, returnUrl: 'http://localhost:8080/account' });
    });

    it('invoices are listed newest first from Stripe', async () => {
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const list = loadFixture('invoices.list', { CUSTOMER_ID: customerId, SUBSCRIPTION_ID: 'sub_x', USER_ID: user.user.id, PLAN_ID: plan.id, PRICE_ID: 'p', PRODUCT_ID: 'p' });
      for (const inv of list.data as Stripe.Invoice[]) fake.addInvoice(customerId, inv);

      const res = await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices', headers: t.bearer(user.accountToken) });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([
        {
          id: 'in_1SZkQ2LkdIwHu7ixR5s6t7u8',
          number: '8F3C2A1B-0002',
          amountCents: 1399,
          currency: 'usd',
          status: 'paid',
          createdAt: new Date(1764720118 * 1000).toISOString(),
          hostedInvoiceUrl: expect.stringMatching(/^https:\/\/invoice\.stripe\.com\//),
          pdfUrl: expect.stringMatching(/\/pdf\?s=ap$/),
        },
        expect.objectContaining({ id: 'in_1SXa2bLkdIwHu7ixQ9b3c4d5', amountCents: 0, number: '8F3C2A1B-0001' }),
      ]);

      const limited = await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices?limit=1', headers: t.bearer(user.accountToken) });
      expect(limited.json()).toHaveLength(1);
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices?limit=0', headers: t.bearer(user.accountToken) })).statusCode).toBe(400);
    });

    it('the reconcile job re-syncs live subscriptions from Stripe', async () => {
      const plan = await createPaidPlan(t);
      const { subscriptionId } = await subscribeThroughStripe(t, fake, user, plan.id);
      fake.patchSubscription(subscriptionId, { status: 'canceled', canceled_at: Math.floor(Date.now() / 1000) });
      await t.db.insert(stripeEvents).values([
        { id: 'evt_ancient', type: 'invoice.paid', processedAt: new Date(Date.now() - 31 * 86_400_000) },
        { id: 'evt_recent', type: 'invoice.paid', processedAt: new Date(Date.now() - 2 * 86_400_000) },
      ]);
      await t.jobs.run(BILLING_JOBS.reconcile, {});
      expect((await stripeRow()).status).toBe('canceled');
      expect(stopSessions).toHaveBeenCalledWith(user.user.id, 'subscription_ended');
      const kept = (await t.db.select().from(stripeEvents)).map((e) => e.id);
      expect(kept).toContain('evt_recent');
      expect(kept).not.toContain('evt_ancient');
    });
  });

  describe('manual and free subscriptions', () => {
    it('change-plan swaps between free plans; paid plans require checkout', async () => {
      const free = await t.createPlan({ slug: 'free', priceCents: 0, maxQuality: '480p' });
      const freeKids = await t.createPlan({ slug: 'free-kids', priceCents: 0, maxQuality: '720p' });
      const paid = await createPaidPlan(t);
      await post('checkout', { planId: free.id });

      const res = await post('change-plan', { planId: freeKids.id });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ provider: 'free', plan: { id: freeKids.id } });
      expect((await t.app.services.entitlements.getForUser(user.user.id)).maxQuality).toBe('720p');

      const refused = await post('change-plan', { planId: paid.id });
      expect(refused.statusCode).toBe(409);
      expect(fake.calls).toHaveLength(0);
    });

    it('cancel ends a manual subscription immediately and stops streams', async () => {
      const granted = await t.createUser({ plan: 'standard' });
      const res = await post('cancel', {}, granted.accountToken);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ provider: 'manual', status: 'canceled', cancelAtPeriodEnd: false });
      expect((await t.app.services.entitlements.getForUser(granted.user.id)).active).toBe(false);
      expect(stopSessions).toHaveBeenCalledWith(granted.user.id, 'subscription_ended');
      const current = await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(granted.accountToken) });
      expect(current.json()).toBeNull();
    });

    it('resume is a no-op for subscriptions that are not being canceled', async () => {
      const granted = await t.createUser({ plan: 'standard' });
      const res = await post('resume', {}, granted.accountToken);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ provider: 'manual', status: 'active' });
    });

    it('portal: 503 without Stripe, 409 without a billing account', async () => {
      expect((await post('portal')).statusCode).toBe(409);
      await t.app.services.settings.set('billing.stripeSecretKey', '');
      const res = await post('portal');
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('billing_not_configured');
    });

    it('invoices are empty for accounts that never paid through Stripe (or when Stripe is off)', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices', headers: t.bearer(user.accountToken) });
      expect(res.json()).toEqual([]);
      await t.db.update(users).set({ stripeCustomerId: 'cus_elsewhere' }).where(eq(users.id, user.user.id));
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices', headers: t.bearer(user.accountToken) })).json()).toEqual([]);
      await t.app.services.settings.set('billing.stripeSecretKey', '');
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices', headers: t.bearer(user.accountToken) })).json()).toEqual([]);
    });

    it('the expire job ends grants past their end date', async () => {
      const plan = await t.createPlan({ slug: 'gift' });
      const expired = await t.createUser({ plan: null });
      const valid = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values([
        { userId: expired.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() - 60_000) },
        { userId: valid.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000) },
      ]);
      await t.jobs.run(BILLING_JOBS.expireGrants, {});
      const rows = await t.db.select().from(subscriptions);
      expect(rows.find((r) => r.userId === expired.user.id)!.status).toBe('canceled');
      expect(rows.find((r) => r.userId === valid.user.id)!.status).toBe('active');
      expect(stopSessions).toHaveBeenCalledWith(expired.user.id, 'subscription_ended');
      expect(stopSessions).not.toHaveBeenCalledWith(valid.user.id, expect.anything());
    });
  });

  it('schedules its maintenance jobs', () => {
    const names = t.jobs.scheduled.map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining([BILLING_JOBS.expireGrants, BILLING_JOBS.reconcile]));
    expect(billingOf(t)).toBe(t.app.services.billing);
  });
});
