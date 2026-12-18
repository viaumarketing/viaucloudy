import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, invites, libraries, planLibraries, plans, subscriptions } from '../../db/schema';
import { DEFAULT_LEVELS } from './defaults';
import type { AccessModuleService } from './service';

describe('access: levels', () => {
  let t: TestContext;
  let admin: TestUser;
  const access = () => t.app.services.access as AccessModuleService;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    admin = await t.createUser({ role: 'admin', plan: null });
  });

  const addLibrary = async (name: string) => {
    const [lib] = await t.db.insert(libraries).values({ name, type: 'movies', paths: ['/media/x'], metadataProvider: 'tmdb' }).returning();
    return lib!;
  };
  const asAdmin = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    t.app.inject({ method, url: `/api/v1${url}`, headers: t.bearer(admin.accountToken), ...(payload ? { payload: payload as object } : {}) });

  describe('default levels', () => {
    it('creates Family and Friends when no level exists, none of them the default', async () => {
      await t.db.delete(subscriptions);
      await t.db.delete(plans);
      expect(await access().levels.ensureDefaults()).toBe(2);

      const rows = await t.db.select().from(plans).orderBy(plans.sortOrder);
      expect(rows.map((r) => r.slug)).toEqual(['family', 'friends']);
      expect(rows.every((r) => r.isActive && !r.isDefault && !r.restrictLibraries)).toBe(true);
      expect(rows[0]).toMatchObject({ maxQuality: '2160p', maxStreams: 4, maxProfiles: 5, downloadsEnabled: false });
      expect(rows[1]).toMatchObject({ maxQuality: '1080p', maxStreams: 2, maxProfiles: 3 });
      expect(DEFAULT_LEVELS).toHaveLength(2);
      expect(await access().levels.defaultLevel()).toBeNull();
    });

    it('does not seed when levels already exist (idempotent)', async () => {
      await t.createPlan({ slug: 'custom' });
      expect(await access().levels.ensureDefaults()).toBe(0);
      expect(await t.db.select().from(plans)).toHaveLength(1);
    });
  });

  it('there is no public level list or storefront any more', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/plans' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/billing/checkout', payload: {} })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/billing/webhook', payload: {} })).statusCode).toBe(404);
  });

  describe('admin level management', () => {
    it('requires an admin', async () => {
      const user = await t.createUser({ plan: null });
      expect((await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans' })).statusCode).toBe(401);
      const asUser = await t.app.inject({ method: 'GET', url: '/api/v1/admin/plans', headers: t.bearer(user.accountToken) });
      expect(asUser.statusCode).toBe(403);
      const create = await t.app.inject({
        method: 'POST',
        url: '/api/v1/admin/plans',
        headers: t.bearer(user.accountToken),
        payload: { slug: 'x', name: 'X' },
      });
      expect(create.statusCode).toBe(403);
    });

    it('lists every level incl. inactive with account counts and library ids', async () => {
      const lib = await addLibrary('Movies');
      const active = await t.createPlan({ slug: 'a', sortOrder: 1 });
      const inactive = await t.createPlan({ slug: 'b', sortOrder: 2, isActive: false });
      await t.db.insert(planLibraries).values({ planId: inactive.id, libraryId: lib.id });
      await t.createUser({ plan: 'a' });
      await t.createUser({ plan: 'a' });
      const canceled = await t.createUser({ plan: 'a' });
      await t.db.update(subscriptions).set({ status: 'canceled' }).where(eq(subscriptions.userId, canceled.user.id));
      const ended = await t.createUser({ plan: 'a' });
      await t.db.update(subscriptions).set({ currentPeriodEnd: new Date(Date.now() - 60_000) }).where(eq(subscriptions.userId, ended.user.id));

      const res = await asAdmin('GET', '/admin/plans');
      expect(res.statusCode).toBe(200);
      const [a, b] = res.json();
      expect(a).toMatchObject({ id: active.id, isActive: true, isDefault: false, subscriberCount: 2, libraryIds: [], libraryNames: null });
      expect(b).toMatchObject({ id: inactive.id, isActive: false, subscriberCount: 0, libraryIds: [lib.id] });
      expect(typeof a.createdAt).toBe('string');
      // No money anywhere.
      expect(a).not.toHaveProperty('priceCents');
      expect(a).not.toHaveProperty('stripePriceId');
    });

    it('validates input', async () => {
      const lib = await addLibrary('Movies');
      const cases: Array<[unknown, number]> = [
        [{ slug: 'Bad Slug', name: 'X' }, 400],
        [{ slug: 'ok', name: '' }, 400],
        [{ slug: 'ok', name: 'X', maxQuality: '8k' }, 400],
        [{ slug: 'ok', name: 'X', maxStreams: 0 }, 400],
        [{ slug: 'ok', name: 'X', restrictLibraries: true }, 400],
        [{ slug: 'ok', name: 'X', restrictLibraries: true, libraryIds: ['00000000-0000-4000-8000-000000000000'] }, 400],
        [{ slug: 'ok', name: 'X', isActive: false, isDefault: true }, 400],
      ];
      for (const [payload, status] of cases) {
        const res = await asAdmin('POST', '/admin/plans', payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(status);
        expect(res.json().error.code).toBe('validation_failed');
      }
      const ok = await asAdmin('POST', '/admin/plans', { slug: 'ok', name: 'X', restrictLibraries: true, libraryIds: [lib.id, lib.id] });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().libraryIds).toEqual([lib.id]);
      expect(ok.json().libraryNames).toEqual(['Movies']);
    });

    it('creates levels with defaults; duplicate slug → 409', async () => {
      const res = await asAdmin('POST', '/admin/plans', { slug: 'cousins', name: 'Cousins' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        slug: 'cousins',
        maxStreams: 2,
        maxProfiles: 5,
        maxQuality: '1080p',
        isActive: true,
        isDefault: false,
        description: null,
        subscriberCount: 0,
      });
      const dup = await asAdmin('POST', '/admin/plans', { slug: 'cousins', name: 'Other' });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('conflict');

      const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'plan.create'));
      expect(entry).toMatchObject({ actorUserId: admin.user.id, targetId: res.json().id });
    });

    it('keeps at most one default level, never an inactive one', async () => {
      const one = (await asAdmin('POST', '/admin/plans', { slug: 'one', name: 'One', isDefault: true })).json();
      expect(one.isDefault).toBe(true);
      const two = (await asAdmin('POST', '/admin/plans', { slug: 'two', name: 'Two', isDefault: true })).json();
      expect(two.isDefault).toBe(true);
      expect((await access().levels.getAdmin(one.id)).isDefault).toBe(false);

      expect((await asAdmin('PATCH', `/admin/plans/${one.id}`, { isDefault: true })).json().isDefault).toBe(true);
      expect((await access().levels.getAdmin(two.id)).isDefault).toBe(false);
      expect((await access().levels.defaultLevel())?.id).toBe(one.id);

      // An inactive level cannot become the default; deactivating the default clears it.
      const bad = await asAdmin('PATCH', `/admin/plans/${two.id}`, { isActive: false, isDefault: true });
      expect(bad.statusCode).toBe(400);
      const off = await asAdmin('PATCH', `/admin/plans/${one.id}`, { isActive: false });
      expect(off.json()).toMatchObject({ isActive: false, isDefault: false });
      expect(await access().levels.defaultLevel()).toBeNull();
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

    it('slug conflicts on update → 409; unknown level → 404; bad id → 400', async () => {
      await t.createPlan({ slug: 'one' });
      const two = await t.createPlan({ slug: 'two' });
      expect((await asAdmin('PATCH', `/admin/plans/${two.id}`, { slug: 'one' })).statusCode).toBe(409);
      expect((await asAdmin('PATCH', '/admin/plans/00000000-0000-4000-8000-000000000000', { name: 'x' })).statusCode).toBe(404);
      expect((await asAdmin('PATCH', '/admin/plans/not-a-uuid', { name: 'x' })).statusCode).toBe(400);
    });

    it('deletes levels no account ever had (with their invite links); 409 otherwise', async () => {
      const created = (await asAdmin('POST', '/admin/plans', { slug: 'temp', name: 'Temp' })).json();
      await t.db.insert(invites).values({ codeHash: 'x'.repeat(64), planId: created.id });
      const del = await asAdmin('DELETE', `/admin/plans/${created.id}`);
      expect(del.statusCode).toBe(200);
      expect(del.json()).toEqual({ ok: true });
      expect(await t.db.select().from(plans).where(eq(plans.id, created.id))).toHaveLength(0);
      expect(await t.db.select().from(invites)).toHaveLength(0);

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
