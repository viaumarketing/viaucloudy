import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, profiles, sessions, users } from '../../db/schema';
import type { FakeStripeGateway } from './fake-gateway';
import { billingOf, createPaidPlan, subscribeThroughStripe, useFakeStripe } from './test-support';

/** Billing seen from other account features: kids profile sessions, and email changes reaching Stripe. */
describe('billing: account integration', () => {
  let t: TestContext;
  let fake: FakeStripeGateway;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    fake = await useFakeStripe(t);
    vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
  });

  const post = (path: string, token: string, payload: object = {}) =>
    t.app.inject({ method: 'POST', url: `/api/v1/billing/${path}`, headers: t.bearer(token), payload });

  describe('kids profile sessions', () => {
    /** A household account that pays through Stripe, with a kids profile selected on one device. */
    async function household(): Promise<{ parent: TestUser; kidsToken: string; planId: string; otherPlanId: string }> {
      const parent = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t, { slug: 'family' });
      const other = await createPaidPlan(t, { slug: 'family-plus', priceCents: 1999 });
      await subscribeThroughStripe(t, fake, parent, plan.id);
      const [kid] = await t.db.insert(profiles).values({ userId: parent.user.id, name: 'Kiddo', isKids: true, maturityLevel: 7 }).returning();
      const kidsToken = await t.app.services.tokens.signAccess({
        sub: parent.user.id,
        role: parent.user.role,
        sid: parent.sessionId,
        did: parent.deviceId,
        pid: kid!.id,
      });
      return { parent, kidsToken, planId: plan.id, otherPlanId: other.id };
    }

    it('cannot check out, change plan, cancel, resume or open the billing portal', async () => {
      const { parent, kidsToken, otherPlanId } = await household();
      const before = fake.calls.length;

      for (const [path, body] of [
        ['checkout', { planId: otherPlanId }],
        ['change-plan', { planId: otherPlanId }],
        ['cancel', {}],
        ['resume', {}],
        ['portal', {}],
      ] as const) {
        const res = await post(path, kidsToken, body);
        expect(res.statusCode, path).toBe(403);
        expect(res.json().error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('restricted profile') });
      }
      // Nothing reached Stripe and the subscription is untouched.
      expect(fake.calls.length).toBe(before);
      const summary = await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(parent.token) });
      expect(summary.json()).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
    });

    it('a teen (13+, not kids) profile session is restricted the same way (authz-1)', async () => {
      const { parent, otherPlanId } = await household();
      const [teen] = await t.db.insert(profiles).values({ userId: parent.user.id, name: 'Teen', isKids: false, maturityLevel: 13 }).returning();
      const teenToken = await t.app.services.tokens.signAccess({
        sub: parent.user.id,
        role: parent.user.role,
        sid: parent.sessionId,
        did: parent.deviceId,
        pid: teen!.id,
      });
      const before = fake.calls.length;
      for (const [path, body] of [
        ['checkout', { planId: otherPlanId }],
        ['change-plan', { planId: otherPlanId }],
        ['cancel', {}],
        ['resume', {}],
        ['portal', {}],
      ] as const) {
        const res = await post(path, teenToken, body);
        expect(res.statusCode, path).toBe(403);
        expect(res.json().error.code).toBe('forbidden');
      }
      expect(fake.calls.length).toBe(before);
      const summary = await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(parent.token) });
      expect(summary.json()).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
    });

    it('may still read the subscription and invoices', async () => {
      const { kidsToken } = await household();
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: t.bearer(kidsToken) });
      expect(res.statusCode).toBe(200);
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/billing/invoices', headers: t.bearer(kidsToken) })).statusCode).toBe(200);
    });

    it('adult profiles and profile-less sessions keep managing billing', async () => {
      const { parent } = await household();
      expect((await post('portal', parent.token)).statusCode).toBe(200);
      expect((await post('cancel', parent.accountToken)).statusCode).toBe(200);
      expect((await post('resume', parent.token)).statusCode).toBe(200);
    });

    it('free checkout is refused from a kids profile too', async () => {
      const free = await t.createPlan({ slug: 'free-tier', priceCents: 0 });
      const user = await t.createUser({ plan: null, profile: { isKids: true, maturityLevel: 7 } });
      expect((await post('checkout', user.token, { planId: free.id })).statusCode).toBe(403);
      // A grown-up's profile-less session (a fresh sign-in has nothing selected) may.
      await t.db.update(sessions).set({ profileId: null }).where(eq(sessions.id, user.sessionId));
      expect((await post('checkout', user.accountToken, { planId: free.id })).statusCode).toBe(200);
    });
  });

  describe('email changes', () => {
    const patchAccount = (user: TestUser, payload: object) =>
      t.app.inject({ method: 'PATCH', url: '/api/v1/auth/account', headers: t.bearer(user.accountToken), payload });

    it('updates the Stripe customer email after PATCH /auth/account changes the address', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);

      const res = await patchAccount(user, { email: 'New.Address@Example.com', currentPassword: user.password });
      expect(res.statusCode, res.body).toBe(200);
      expect(fake.callsOf('updateCustomer')).toEqual([[customerId, { email: 'new.address@example.com' }]]);
      expect(fake.customers.get(customerId)!.email).toBe('new.address@example.com');
    });

    it('does not call Stripe for display-name changes, accounts without a customer, or without Stripe keys', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      await subscribeThroughStripe(t, fake, user, plan.id);
      expect((await patchAccount(user, { displayName: 'Renamed' })).statusCode).toBe(200);

      const noCustomer = await t.createUser({ plan: null });
      expect((await patchAccount(noCustomer, { email: 'fresh@example.com', currentPassword: noCustomer.password })).statusCode).toBe(200);
      expect(fake.callsOf('updateCustomer')).toEqual([]);

      await t.app.services.settings.reset(['billing.stripeSecretKey']);
      expect((await patchAccount(user, { email: 'offline@example.com', currentPassword: user.password })).statusCode).toBe(200);
      expect(fake.callsOf('updateCustomer')).toEqual([]);
    });

    it('never fails the email change when Stripe does: logs and audit-logs instead', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
      fake.failNext('updateCustomer');

      const res = await patchAccount(user, { email: 'outage@example.com', currentPassword: user.password });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().email).toBe('outage@example.com');
      const [row] = await t.db.select({ email: users.email }).from(users).where(eq(users.id, user.user.id));
      expect(row!.email).toBe('outage@example.com');

      const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'billing.customer_email_sync_failed'));
      expect(entry).toMatchObject({ actorUserId: user.user.id, targetType: 'user', targetId: user.user.id });
      expect(JSON.parse(entry!.meta!)).toMatchObject({ customerId, reason: 'provider_error' });
    });

    it('a late sync for an address that was changed again never overwrites the newer one at Stripe', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
      expect((await patchAccount(user, { email: 'second@example.com', currentPassword: user.password })).statusCode).toBe(200);
      expect(fake.customers.get(customerId)!.email).toBe('second@example.com');

      // The sync of an earlier change ("first@") arrives after "second@" was saved and synced.
      await billingOf(t).syncCustomerEmail(user.user.id, 'first@example.com');
      expect(fake.callsOf('updateCustomer')).toEqual([[customerId, { email: 'second@example.com' }]]);
      expect(fake.customers.get(customerId)!.email).toBe('second@example.com');
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'billing.customer_email_sync_failed'))).toEqual([]);
    });

    it('ends on the newest address when a second change commits while the first update is in flight', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      const { customerId } = await subscribeThroughStripe(t, fake, user, plan.id);
      const original = fake.updateCustomer.bind(fake);
      const spy = vi.spyOn(fake, 'updateCustomer').mockImplementationOnce(async (id, input) => {
        // The other request saved "third@" (and synced it) before this Stripe call for "second@" landed.
        await t.db.update(users).set({ email: 'third@example.com' }).where(eq(users.id, user.user.id));
        await original(id, { email: 'third@example.com' });
        await original(id, input);
      });
      try {
        expect((await patchAccount(user, { email: 'second@example.com', currentPassword: user.password })).statusCode).toBe(200);
      } finally {
        spy.mockRestore();
      }
      expect(fake.customers.get(customerId)!.email).toBe('third@example.com');
      expect(fake.callsOf('updateCustomer').at(-1)).toEqual([customerId, { email: 'third@example.com' }]);
    });

    it('never throws, even when the failure cannot be audit-logged', async () => {
      const user = await t.createUser({ plan: null });
      const plan = await createPaidPlan(t);
      await subscribeThroughStripe(t, fake, user, plan.id);
      fake.failNext('updateCustomer');
      const audit = vi.spyOn(t.app.services.audit, 'record').mockRejectedValueOnce(new Error('database is down'));
      try {
        await expect(billingOf(t).syncCustomerEmail(user.user.id, user.user.email)).resolves.toBeUndefined();
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'billing.customer_email_sync_failed' }));
      } finally {
        audit.mockRestore();
      }
    });

    it('records a customer Stripe no longer knows (keys switched) as a failed sync', async () => {
      const user = await t.createUser({ plan: null });
      await t.db.update(users).set({ stripeCustomerId: 'cus_from_other_account' }).where(eq(users.id, user.user.id));
      const res = await patchAccount(user, { email: 'switched@example.com', currentPassword: user.password });
      expect(res.statusCode).toBe(200);
      const [entry] = await t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'billing.customer_email_sync_failed'), eq(auditLog.targetId, user.user.id)));
      expect(JSON.parse(entry!.meta!)).toMatchObject({ customerId: 'cus_from_other_account', reason: 'customer_not_found' });
      // The session that made the change is untouched.
      const [session] = await t.db.select().from(sessions).where(eq(sessions.id, user.sessionId));
      expect(session!.revokedAt).toBeNull();
    });
  });
});
