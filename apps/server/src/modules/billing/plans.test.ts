import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, libraries, planLibraries, plans, subscriptions } from '../../db/schema';
import { DEFAULT_PLANS } from './defaults';
import { billingOf, createPaidPlan, useFakeStripe } from './test-support';

describe('billing: plans', () => {
  let t: TestContext;
  let admin: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    billingOf(t).setGatewayFactory(null);
    admin = await t.createUser({ role: 'admin', plan: null });
  });

  const addLibrary = async (name: string) => {
    const [lib] = await t.db.insert(libraries).values({ name, type: 'movies', paths: ['/media/x'], metadataProvider: 'tmdb' }).returning();
    return lib!;
  };
  const asAdmin = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    t.app.inject({ method, url: `/api/v1${url}`, headers: t.bearer(admin.accountToken), ...(payload ? { payload: payload as object } : {}) });

  describe('default packages', () => {
    it('seeds Basic/Standard/Premium in the configured currency when no plan exists', async () => {
      await t.db.delete(subscriptions);
      await t.db.delete(plans);
      await t.app.services.settings.set('billing.currency', 'eur');
      expect(await billingOf(t).plans.ensureDefaults()).toBe(3);

      const rows = await t.db.select().from(plans).orderBy(plans.sortOrder);
      expect(rows.map((r) => r.slug)).toEqual(['basic', 'standard', 'premium']);
      expect(rows.every((r) => r.currency === 'eur' && r.priceCents > 0 && r.isActive && r.features.length > 0)).toBe(true);
      expect(rows[0]).toMatchObject({ maxQuality: '720p', maxStreams: 1, maxProfiles: 2, downloadsEnabled: false });
      expect(rows[1]).toMatchObject({ maxQuality: '1080p', maxStreams: 2, maxProfiles: 5, isFeatured: true });
      expect(rows[2]).toMatchObject({ maxQuality: '2160p', maxStreams: 4, maxProfiles: 5, downloadsEnabled: false });
      expect(DEFAULT_PLANS).toHaveLength(3);
    });

    it('does not seed when plans already exist (idempotent)', async () => {
      await t.createPlan({ slug: 'custom' });
      expect(await billingOf(t).plans.ensureDefaults()).toBe(0);
      expect(await t.db.select().from(plans)).toHaveLength(1);
    });
  });

  describe('GET /plans (public)', () => {
    it('lists active plans ordered by sortOrder with library names for restricted plans', async () => {
      const kidsLib = await addLibrary('Kids Movies');
      const third = await t.createPlan({ slug: 'premium', name: 'Premium', sortOrder: 30, priceCents: 1999 });
      const first = await t.createPlan({ slug: 'kids', name: 'Kids', sortOrder: 10, priceCents: 499, restrictLibraries: true });
      await t.db.insert(libraries).values({ name: 'Unrelated', type: 'shows', paths: ['/media/y'], metadataProvider: 'tvdb' });
      await t.db.insert(planLibraries).values({ planId: first.id, libraryId: kidsLib.id });
      const second = await t.createPlan({ slug: 'standard', name: 'Standard', sortOrder: 20, priceCents: 1399, isFeatured: true });
      await t.createPlan({ slug: 'legacy', name: 'Legacy', sortOrder: 5, isActive: false });

      const res = await t.app.inject({ method: 'GET', url: '/api/v1/plans' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.map((p: { id: string }) => p.id)).toEqual([first.id, second.id, third.id]);
      expect(body[0]).toMatchObject({ slug: 'kids', libraryNames: ['Kids Movies'], priceCents: 499 });
      expect(body[1]).toMatchObject({ isFeatured: true, libraryNames: null });
      // Public shape only: no Stripe ids / admin fields leak.
      expect(body[0]).not.toHaveProperty('stripePriceId');
      expect(body[0]).not.toHaveProperty('isActive');
    });
  });

  describe('admin plan management', () => {
    it('requires an admin', async () => {
      const user = await t.createUser({ plan: null });
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans' })).statusCode).toBe(401);
      const asUser = await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans', headers: t.bearer(user.accountToken) });
      expect(asUser.statusCode).toBe(403);
      const create = await t.app.inject({
        method: 'POST',
        url: '/api/v1/admin/plans',
        headers: t.bearer(user.accountToken),
        payload: { slug: 'x', name: 'X', priceCents: 0 },
      });
      expect(create.statusCode).toBe(403);
    });

    it('lists every plan incl. inactive with subscriber counts, library ids and Stripe ids', async () => {
      const lib = await addLibrary('Movies');
      const active = await t.createPlan({ slug: 'a', sortOrder: 1, stripeProductId: 'prod_1', stripePriceId: 'price_1' });
      const inactive = await t.createPlan({ slug: 'b', sortOrder: 2, isActive: false });
      await t.db.insert(planLibraries).values({ planId: inactive.id, libraryId: lib.id });
      await t.createUser({ plan: 'a' });
      await t.createUser({ plan: 'a' });
      const canceled = await t.createUser({ plan: 'a' });
      await t.db.update(subscriptions).set({ status: 'canceled' }).where(eq(subscriptions.userId, canceled.user.id));

      const res = await asAdmin('GET', '/admin/plans');
      expect(res.statusCode).toBe(200);
      const [a, b] = res.json();
      expect(a).toMatchObject({ id: active.id, isActive: true, subscriberCount: 2, stripeProductId: 'prod_1', stripePriceId: 'price_1', libraryIds: [] });
      expect(b).toMatchObject({ id: inactive.id, isActive: false, subscriberCount: 0, libraryIds: [lib.id], stripePriceId: null });
      expect(typeof a.createdAt).toBe('string');
    });

    it('validates input', async () => {
      const lib = await addLibrary('Movies');
      const cases: Array<[unknown, number]> = [
        [{ slug: 'Bad Slug', name: 'X', priceCents: 100 }, 400],
        [{ slug: 'ok', name: '', priceCents: 100 }, 400],
        [{ slug: 'ok', name: 'X', priceCents: -1 }, 400],
        [{ slug: 'ok', name: 'X', priceCents: 100, currency: 'dollars' }, 400],
        [{ slug: 'ok', name: 'X', priceCents: 100, maxQuality: '8k' }, 400],
        [{ slug: 'ok', name: 'X', priceCents: 100, restrictLibraries: true }, 400],
        [{ slug: 'ok', name: 'X', priceCents: 100, restrictLibraries: true, libraryIds: ['00000000-0000-4000-8000-000000000000'] }, 400],
      ];
      for (const [payload, status] of cases) {
        const res = await asAdmin('POST', '/admin/plans', payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(status);
        expect(res.json().error.code).toBe('validation_failed');
      }
      const ok = await asAdmin('POST', '/admin/plans', { slug: 'ok', name: 'X', priceCents: 100, restrictLibraries: true, libraryIds: [lib.id, lib.id] });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().libraryIds).toEqual([lib.id]);
    });

    it('creates plans with defaults and the configured currency; duplicate slug → 409', async () => {
      await t.app.services.settings.set('billing.currency', 'gbp');
      const res = await asAdmin('POST', '/admin/plans', { slug: 'family', name: 'Family', priceCents: 1599, features: ['4 screens'] });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        slug: 'family',
        currency: 'gbp',
        interval: 'month',
        maxStreams: 1,
        maxProfiles: 5,
        maxQuality: '1080p',
        isActive: true,
        features: ['4 screens'],
        description: null,
        stripePriceId: null, // Stripe not configured
        subscriberCount: 0,
      });
      const dup = await asAdmin('POST', '/admin/plans', { slug: 'family', name: 'Other', priceCents: 0 });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('conflict');

      const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'plan.create'));
      expect(entry).toMatchObject({ actorUserId: admin.user.id, targetId: res.json().id });
    });

    it('syncs paid plans to Stripe on create (product + price), never free plans', async () => {
      const fake = await useFakeStripe(t);
      const paid = await asAdmin('POST', '/admin/plans', { slug: 'gold', name: 'Gold', description: 'Shiny', priceCents: 2499, currency: 'usd', interval: 'year' });
      expect(paid.statusCode).toBe(200);
      const body = paid.json();
      expect(body.stripeProductId).toMatch(/^prod_/);
      expect(body.stripePriceId).toMatch(/^price_/);
      expect(fake.products.get(body.stripeProductId)).toMatchObject({ name: 'Gold', description: 'Shiny', metadata: { planId: body.id } });
      expect(fake.prices.get(body.stripePriceId)).toMatchObject({ unit_amount: 2499, currency: 'usd', interval: 'year', active: true });

      const free = await asAdmin('POST', '/admin/plans', { slug: 'free', name: 'Free', priceCents: 0 });
      expect(free.json()).toMatchObject({ stripeProductId: null, stripePriceId: null });
      expect(fake.callsOf('createProduct')).toHaveLength(1);
    });

    it('keeps the plan when Stripe fails during create (synced lazily later)', async () => {
      const fake = await useFakeStripe(t);
      fake.failNext('createProduct');
      const res = await asAdmin('POST', '/admin/plans', { slug: 'flaky', name: 'Flaky', priceCents: 999 });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ slug: 'flaky', stripePriceId: null });
    });

    it('price changes create a new Stripe price and archive the old one; renames update the product', async () => {
      const fake = await useFakeStripe(t);
      const created = (await asAdmin('POST', '/admin/plans', { slug: 'std', name: 'Standard', priceCents: 1299 })).json();
      const oldPrice = created.stripePriceId;

      const res = await asAdmin('PATCH', `/admin/plans/${created.id}`, { priceCents: 1499, name: 'Standard HD' });
      expect(res.statusCode).toBe(200);
      const updated = res.json();
      expect(updated).toMatchObject({ priceCents: 1499, name: 'Standard HD', stripeProductId: created.stripeProductId });
      expect(updated.stripePriceId).toMatch(/^price_/);
      expect(updated.stripePriceId).not.toBe(oldPrice);
      expect(fake.prices.get(oldPrice)!.active).toBe(false);
      expect(fake.prices.get(updated.stripePriceId)).toMatchObject({ unit_amount: 1499, active: true });
      expect(fake.products.get(created.stripeProductId)!.name).toBe('Standard HD');

      // Non-price edits keep the price.
      const again = (await asAdmin('PATCH', `/admin/plans/${created.id}`, { maxStreams: 3, features: ['More screens'] })).json();
      expect(again).toMatchObject({ stripePriceId: updated.stripePriceId, maxStreams: 3, features: ['More screens'] });

      // Deactivation archives the product (hidden from the pricing page).
      await asAdmin('PATCH', `/admin/plans/${created.id}`, { isActive: false });
      expect(fake.products.get(created.stripeProductId)!.active).toBe(false);
      const pub = (await t.app.inject({ method: 'GET', url: '/api/v1/plans' })).json();
      expect(pub.find((p: { id: string }) => p.id === created.id)).toBeUndefined();
    });

    it('clears the Stripe price on price changes while Stripe is not configured', async () => {
      const plan = await createPaidPlan(t, { slug: 'p', stripeProductId: 'prod_old', stripePriceId: 'price_old' });
      const res = await asAdmin('PATCH', `/admin/plans/${plan.id}`, { currency: 'EUR' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ currency: 'eur', stripePriceId: null, stripeProductId: 'prod_old' });
    });

    it('updating limits or libraries invalidates cached entitlements', async () => {
      const lib = await addLibrary('Movies');
      const plan = await t.createPlan({ slug: 'basic', maxStreams: 1 });
      const { user } = await t.createUser({ plan: 'basic' });
      expect((await t.app.services.entitlements.getForUser(user.id)).maxStreams).toBe(1);

      const res = await asAdmin('PATCH', `/admin/plans/${plan.id}`, { maxStreams: 3, restrictLibraries: true, libraryIds: [lib.id] });
      expect(res.statusCode).toBe(200);
      const ent = await t.app.services.entitlements.getForUser(user.id);
      expect(ent).toMatchObject({ maxStreams: 3, libraryIds: [lib.id] });

      // Restricting without libraries is rejected.
      const bad = await asAdmin('PATCH', `/admin/plans/${plan.id}`, { libraryIds: [] });
      expect(bad.statusCode).toBe(400);
    });

    it('slug conflicts on update → 409; unknown plan → 404; bad id → 400', async () => {
      await t.createPlan({ slug: 'one' });
      const two = await t.createPlan({ slug: 'two' });
      expect((await asAdmin('PATCH', `/admin/plans/${two.id}`, { slug: 'one' })).statusCode).toBe(409);
      expect((await asAdmin('PATCH', '/admin/plans/00000000-0000-4000-8000-000000000000', { name: 'x' })).statusCode).toBe(404);
      expect((await asAdmin('PATCH', '/admin/plans/not-a-uuid', { name: 'x' })).statusCode).toBe(400);
    });

    it('deletes plans without subscribers (archiving them at Stripe); 409 with subscribers', async () => {
      const fake = await useFakeStripe(t);
      const created = (await asAdmin('POST', '/admin/plans', { slug: 'temp', name: 'Temp', priceCents: 500 })).json();
      const del = await asAdmin('DELETE', `/admin/plans/${created.id}`);
      expect(del.statusCode).toBe(200);
      expect(del.json()).toEqual({ ok: true });
      expect(await t.db.select().from(plans).where(eq(plans.id, created.id))).toHaveLength(0);
      expect(fake.prices.get(created.stripePriceId)!.active).toBe(false);
      expect(fake.products.get(created.stripeProductId)!.active).toBe(false);

      const used = await t.createPlan({ slug: 'used' });
      const { user } = await t.createUser({ plan: 'used' });
      await t.db.update(subscriptions).set({ status: 'canceled' }).where(eq(subscriptions.userId, user.id));
      const blocked = await asAdmin('DELETE', `/admin/plans/${used.id}`);
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error).toMatchObject({ code: 'conflict', details: { subscriptionCount: 1 } });

      expect((await asAdmin('DELETE', `/admin/plans/${created.id}`)).statusCode).toBe(404);
    });
  });
});
