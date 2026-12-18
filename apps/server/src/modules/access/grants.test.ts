import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, subscriptions } from '../../db/schema';
import { ACCESS_JOBS } from './service';

describe('access: giving and taking access', () => {
  let t: TestContext;
  let admin: TestUser;
  let viewer: TestUser;
  let stopSessions: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.createUser({ role: 'owner', plan: null });
    viewer = await t.createUser({ plan: null });
    stopSessions = vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
  });

  const grant = (userId: string, payload: object, token = admin.accountToken) =>
    t.app.inject({ method: 'POST', url: `/api/v1/admin/users/${userId}/subscription`, headers: t.bearer(token), payload });
  const revoke = (userId: string, token = admin.accountToken) =>
    t.app.inject({ method: 'DELETE', url: `/api/v1/admin/users/${userId}/subscription`, headers: t.bearer(token) });
  const rowsOf = (userId: string) => t.db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
  const me = async (token = viewer.accountToken) =>
    (await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: t.bearer(token) })).json();

  it('requires an admin', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    expect((await grant(viewer.user.id, { planId: plan.id }, viewer.accountToken)).statusCode).toBe(403);
    expect((await revoke(viewer.user.id, viewer.accountToken)).statusCode).toBe(403);
    const anon = await t.app.inject({ method: 'DELETE', url: `/api/v1/admin/users/${viewer.user.id}/subscription` });
    expect(anon.statusCode).toBe(401);
  });

  it('gives a level (even an inactive one) and audit-logs it', async () => {
    const plan = await t.createPlan({ slug: 'friends', name: 'Friends', isActive: false, maxStreams: 3 });
    const until = new Date(Date.now() + 30 * 86_400_000);
    const res = await grant(viewer.user.id, { planId: plan.id, currentPeriodEnd: until.toISOString(), note: 'Summer at the lake' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ provider: 'manual', status: 'active', currentPeriodEnd: until.toISOString(), plan: { id: plan.id } });

    const [row] = await rowsOf(viewer.user.id);
    expect(row).toMatchObject({ grantedByUserId: admin.user.id, note: 'Summer at the lake', provider: 'manual' });
    expect(await t.app.services.entitlements.getForUser(viewer.user.id)).toMatchObject({ active: true, maxStreams: 3 });
    expect((await me()).subscription).toMatchObject({ plan: { name: 'Friends' }, currentPeriodEnd: until.toISOString() });

    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'subscription.grant'));
    expect(entry).toMatchObject({ actorUserId: admin.user.id, targetType: 'user', targetId: viewer.user.id });
    expect(JSON.parse(entry!.meta!)).toMatchObject({ planId: plan.id, note: 'Summer at the lake' });
  });

  it('replaces the access the account had, whatever gave it', async () => {
    const basic = await t.createPlan({ slug: 'basic', maxQuality: '720p' });
    const best = await t.createPlan({ slug: 'best', maxQuality: '2160p' });
    // A row bought in an earlier version (Stripe) is replaced like any other.
    await t.db.insert(subscriptions).values({ userId: viewer.user.id, planId: basic.id, provider: 'stripe', status: 'active' });
    const res = await grant(viewer.user.id, { planId: best.id, currentPeriodEnd: null });
    expect(res.statusCode).toBe(200);
    const rows = await rowsOf(viewer.user.id);
    expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
    expect(rows.find((r) => r.planId === basic.id)!.status).toBe('canceled');
    expect((await t.app.services.entitlements.getForUser(viewer.user.id)).maxQuality).toBe('2160p');
  });

  it('validates input', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    expect((await grant(viewer.user.id, { planId: 'nope' })).statusCode).toBe(400);
    const past = await grant(viewer.user.id, { planId: plan.id, currentPeriodEnd: new Date(Date.now() - 1000).toISOString() });
    expect(past.statusCode).toBe(400);
    expect((await grant(viewer.user.id, { planId: plan.id, currentPeriodEnd: 'tomorrow' })).statusCode).toBe(400);
    expect((await grant('00000000-0000-4000-8000-000000000000', { planId: plan.id })).statusCode).toBe(404);
    expect((await grant(viewer.user.id, { planId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
  });

  it('takes access away and stops streams', async () => {
    const plan = await t.createPlan({ slug: 'vip' });
    await grant(viewer.user.id, { planId: plan.id });
    const res = await revoke(viewer.user.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect((await rowsOf(viewer.user.id))[0]!.status).toBe('canceled');
    expect((await t.app.services.entitlements.getForUser(viewer.user.id)).active).toBe(false);
    expect(stopSessions).toHaveBeenCalledWith(viewer.user.id, 'subscription_ended');
    expect(
      await t.db.select().from(auditLog).where(and(eq(auditLog.action, 'subscription.revoke'), eq(auditLog.targetId, viewer.user.id))),
    ).toHaveLength(1);

    // Nothing left to take away.
    expect((await revoke(viewer.user.id)).statusCode).toBe(404);
  });

  it('parallel grants leave exactly one live access row', async () => {
    const plans = await Promise.all(['a', 'b', 'c', 'd'].map((slug) => t.createPlan({ slug })));
    const results = await Promise.all(plans.map((p) => grant(viewer.user.id, { planId: p.id })));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect((await rowsOf(viewer.user.id)).filter((r) => r.status === 'active')).toHaveLength(1);
  });

  describe('end dates', () => {
    it('access past its end date is over before the hourly job runs, then the job ends it', async () => {
      const plan = await t.createPlan({ slug: 'gift' });
      await t.db.insert(subscriptions).values({
        userId: viewer.user.id,
        planId: plan.id,
        provider: 'manual',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() - 60_000),
      });
      expect((await me()).subscription).toBeNull();
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).active).toBe(false);

      await t.jobs.run(ACCESS_JOBS.expire, {});
      expect((await rowsOf(viewer.user.id))[0]).toMatchObject({ status: 'canceled' });
      expect(stopSessions).toHaveBeenCalledWith(viewer.user.id, 'subscription_ended');
    });

    it('rows bought in an earlier version count until their paid period ends, like any other', async () => {
      const plan = await t.createPlan({ slug: 'old-premium' });
      const other = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values([
        { userId: viewer.user.id, planId: plan.id, provider: 'stripe', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000) },
        { userId: other.user.id, planId: plan.id, provider: 'stripe', status: 'past_due', currentPeriodEnd: new Date(Date.now() - 60_000) },
      ]);
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).active).toBe(true);
      expect((await t.app.services.entitlements.getForUser(other.user.id)).active).toBe(false);
      expect((await me()).subscription).toMatchObject({ provider: 'stripe', status: 'active' });

      await t.jobs.run(ACCESS_JOBS.expire, {});
      expect((await rowsOf(other.user.id))[0]!.status).toBe('canceled');
      expect((await rowsOf(viewer.user.id))[0]!.status).toBe('active');
    });

    it('admin account counts skip access past its end date', async () => {
      const plan = await t.createPlan({ slug: 'gift' });
      const other = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values([
        { userId: viewer.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() - 60_000) },
        { userId: other.user.id, planId: plan.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000) },
      ]);
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans', headers: t.bearer(admin.accountToken) });
      expect(res.json().find((p: { id: string }) => p.id === plan.id).subscriberCount).toBe(1);
    });

    it('shows the access that counts over a newer row that does not', async () => {
      const kept = await t.createPlan({ slug: 'kept' });
      const pending = await t.createPlan({ slug: 'pending' });
      await t.db.insert(subscriptions).values([
        { userId: viewer.user.id, planId: kept.id, provider: 'manual', status: 'active' },
        // An unfinished purchase from an earlier version, newer than the access that counts.
        { userId: viewer.user.id, planId: pending.id, provider: 'stripe', status: 'incomplete', createdAt: new Date(Date.now() + 1000) },
      ]);
      expect((await me()).subscription).toMatchObject({ plan: { id: kept.id } });
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).planId).toBe(kept.id);
    });
  });

  it('exposes grants to other modules through app.services.access', async () => {
    const plan = await t.createPlan({ slug: 'starter' });
    const summary = await t.app.services.access.grantManualSubscription({ userId: viewer.user.id, planId: plan.id });
    expect(summary).toMatchObject({ provider: 'manual', status: 'active', plan: { id: plan.id } });
    expect(await t.app.services.access.revokeSubscriptions(viewer.user.id)).toBe(1);
  });
});
