import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, subscriptions } from '../../db/schema';
import type { FakeStripeGateway } from './fake-gateway';
import { createPaidPlan, subscribeThroughStripe, useFakeStripe } from './test-support';

describe('billing: admin subscription grants', () => {
  let t: TestContext;
  let fake: FakeStripeGateway;
  let admin: TestUser;
  let customer: TestUser;
  let stopSessions: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    fake = await useFakeStripe(t);
    admin = await t.createUser({ role: 'owner', plan: null });
    customer = await t.createUser({ plan: null });
    stopSessions = vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
  });

  const grant = (userId: string, payload: object, query = '', token = admin.accountToken) =>
    t.app.inject({ method: 'POST', url: `/api/v1/admin/users/${userId}/subscription${query}`, headers: t.bearer(token), payload });
  const revoke = (userId: string, token = admin.accountToken) =>
    t.app.inject({ method: 'DELETE', url: `/api/v1/admin/users/${userId}/subscription`, headers: t.bearer(token) });
  const rowsOf = (userId: string) => t.db.select().from(subscriptions).where(eq(subscriptions.userId, userId));

  it('requires an admin', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    expect((await grant(customer.user.id, { planId: plan.id }, '', customer.accountToken)).statusCode).toBe(403);
    expect((await revoke(customer.user.id, customer.accountToken)).statusCode).toBe(403);
    const anon = await t.app.inject({ method: 'DELETE', url: `/api/v1/admin/users/${customer.user.id}/subscription` });
    expect(anon.statusCode).toBe(401);
  });

  it('grants a manual subscription (even on inactive plans) and audit-logs it', async () => {
    const plan = await t.createPlan({ slug: 'friends', name: 'Friends & Family', isActive: false, maxStreams: 3 });
    const until = new Date(Date.now() + 30 * 86_400_000);
    const res = await grant(customer.user.id, { planId: plan.id, currentPeriodEnd: until.toISOString(), note: 'Birthday gift' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ provider: 'manual', status: 'active', currentPeriodEnd: until.toISOString(), plan: { id: plan.id } });

    const [row] = await rowsOf(customer.user.id);
    expect(row).toMatchObject({ grantedByUserId: admin.user.id, note: 'Birthday gift', provider: 'manual' });
    expect(await t.app.services.entitlements.getForUser(customer.user.id)).toMatchObject({ active: true, maxStreams: 3 });

    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'subscription.grant'));
    expect(entry).toMatchObject({ actorUserId: admin.user.id, targetType: 'user', targetId: customer.user.id });
    expect(JSON.parse(entry!.meta!)).toMatchObject({ planId: plan.id, note: 'Birthday gift' });
  });

  it('replaces the existing manual/free subscription', async () => {
    const basic = await t.createPlan({ slug: 'basic', maxQuality: '720p' });
    const premium = await t.createPlan({ slug: 'premium', maxQuality: '2160p' });
    await grant(customer.user.id, { planId: basic.id });
    const res = await grant(customer.user.id, { planId: premium.id, currentPeriodEnd: null });
    expect(res.statusCode).toBe(200);
    const rows = await rowsOf(customer.user.id);
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
    expect(rows.find((r) => r.planId === basic.id)!.status).toBe('canceled');
    expect((await t.app.services.entitlements.getForUser(customer.user.id)).maxQuality).toBe('2160p');
  });

  it('validates input', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    expect((await grant(customer.user.id, { planId: 'nope' })).statusCode).toBe(400);
    const past = await grant(customer.user.id, { planId: plan.id, currentPeriodEnd: new Date(Date.now() - 1000).toISOString() });
    expect(past.statusCode).toBe(400);
    expect((await grant(customer.user.id, { planId: plan.id, currentPeriodEnd: 'tomorrow' })).statusCode).toBe(400);
    expect((await grant('00000000-0000-4000-8000-000000000000', { planId: plan.id })).statusCode).toBe(404);
    expect((await grant(customer.user.id, { planId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await grant(customer.user.id, { planId: plan.id }, '?force=maybe')).statusCode).toBe(400);
  });

  it('refuses to override a Stripe subscription unless forced, then cancels it at Stripe immediately', async () => {
    const paid = await createPaidPlan(t);
    const comp = await t.createPlan({ slug: 'comp' });
    const { subscriptionId } = await subscribeThroughStripe(t, fake, customer, paid.id);

    const refused = await grant(customer.user.id, { planId: comp.id });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.details).toEqual({ stripeSubscriptionIds: [subscriptionId] });
    expect(fake.callsOf('cancelSubscriptionNow')).toHaveLength(0);

    const forced = await grant(customer.user.id, { planId: comp.id, note: 'Moved to comp' }, '?force=true');
    expect(forced.statusCode, forced.body).toBe(200);
    expect(fake.rawSubscription(subscriptionId).status).toBe('canceled');
    const rows = await rowsOf(customer.user.id);
    expect(rows.find((r) => r.provider === 'stripe')!.status).toBe('canceled');
    expect(rows.find((r) => r.provider === 'manual')!.status).toBe('active');
    expect((await t.app.services.entitlements.getForUser(customer.user.id)).planId).toBe(comp.id);
  });

  it('forcing requires Stripe to be configured', async () => {
    const paid = await createPaidPlan(t);
    const comp = await t.createPlan({ slug: 'comp' });
    await subscribeThroughStripe(t, fake, customer, paid.id);
    await t.app.services.settings.set('billing.stripeSecretKey', '');
    const res = await grant(customer.user.id, { planId: comp.id }, '?force=1');
    expect(res.statusCode).toBe(503);
    expect((await rowsOf(customer.user.id)).find((r) => r.provider === 'stripe')!.status).toBe('active');
  });

  it('revokes manual subscriptions and stops streams', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    await grant(customer.user.id, { planId: plan.id });
    const res = await revoke(customer.user.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect((await rowsOf(customer.user.id))[0]!.status).toBe('canceled');
    expect((await t.app.services.entitlements.getForUser(customer.user.id)).active).toBe(false);
    expect(stopSessions).toHaveBeenCalledWith(customer.user.id, 'subscription_ended');
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.action, 'subscription.revoke'), eq(auditLog.targetId, customer.user.id)))).toHaveLength(1);

    // Nothing left to revoke.
    expect((await revoke(customer.user.id)).statusCode).toBe(404);
  });

  it('revoke cancels Stripe subscriptions immediately', async () => {
    const paid = await createPaidPlan(t);
    const { subscriptionId } = await subscribeThroughStripe(t, fake, customer, paid.id);
    const res = await revoke(customer.user.id);
    expect(res.statusCode).toBe(200);
    expect(fake.rawSubscription(subscriptionId).status).toBe('canceled');
    expect((await rowsOf(customer.user.id))[0]!.status).toBe('canceled');
    expect((await t.app.services.entitlements.getForUser(customer.user.id)).active).toBe(false);
  });

  it('exposes grants to other modules through app.services.billing', async () => {
    const plan = await t.createPlan({ slug: 'starter' });
    const summary = await t.app.services.billing.grantManualSubscription({ userId: customer.user.id, planId: plan.id });
    expect(summary).toMatchObject({ provider: 'manual', status: 'active', plan: { id: plan.id } });
    expect(await t.app.services.billing.isStripeConfigured()).toBe(true);
    expect(await t.app.services.billing.revokeSubscriptions(customer.user.id)).toBe(1);
  });
});
