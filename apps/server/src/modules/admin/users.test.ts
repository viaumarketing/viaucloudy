import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUser, AdminUserDetail, AdminUserPage } from '@vyntrix/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, devices, playbackSessions, profiles, sessions, subscriptions, users } from '../../db/schema';
import { verifyPassword } from '../../lib/passwords';
import { requester, seedHistory, seedLibrary, seedMovie, seedPlayback, seedShow } from './test-support';

describe('admin users', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null, email: 'owner@example.com' });
    admin = await t.createUser({ role: 'admin', plan: null, email: 'admin@example.com' });
  });

  describe('GET /admin/users', () => {
    it('lists newest first with subscription summary, profile and device counts', async () => {
      const viewer = await t.createUser({ email: 'viewer@example.com', plan: { slug: 'premium', name: 'Premium' } });
      await t.db.insert(profiles).values({ userId: viewer.user.id, name: 'Kid', isKids: true });
      // A second signed-in device, and a revoked one that must not count.
      const [d2] = await t.db.insert(devices).values({ userId: viewer.user.id, name: 'TV', platform: 'android_tv' }).returning();
      await t.db.insert(sessions).values({ userId: viewer.user.id, deviceId: d2!.id, refreshTokenHash: 'h2', expiresAt: new Date(Date.now() + 86_400_000) });
      await t.db.insert(devices).values({ userId: viewer.user.id, name: 'Old phone', platform: 'ios', revokedAt: new Date() });

      const res = await req('GET', '/admin/users', admin.token);
      expect(res.statusCode).toBe(200);
      const page = res.json<AdminUserPage>();
      expect(page.items.map((u) => u.email)).toEqual(['viewer@example.com', 'admin@example.com', 'owner@example.com']);
      expect(page.total).toBe(3);
      expect(page.nextCursor).toBeNull();
      const v = page.items[0]!;
      expect(v).toMatchObject({ role: 'user', disabled: false, profileCount: 2, deviceCount: 2 });
      expect(v.subscription).toMatchObject({ planName: 'Premium', status: 'active', provider: 'manual', currentPeriodEnd: null });
      expect(page.items[1]!.subscription).toBeNull();
    });

    it('shows the same current access as /auth/me: access past its end date is over, entitled rows win', async () => {
      const gift = await t.createPlan({ slug: 'gift', name: 'Gift' });
      const premium = await t.createPlan({ slug: 'premium', name: 'Premium' });
      // Access past its end date (the hourly expiry job has not marked it canceled yet).
      const lapsed = await t.createUser({ email: 'lapsed@example.com', plan: null });
      await t.db
        .insert(subscriptions)
        .values({ userId: lapsed.user.id, planId: gift.id, provider: 'manual', status: 'active', currentPeriodEnd: new Date(Date.now() - 86_400_000) });
      // Active access plus a newer, unfinished purchase from an earlier version: the access is what they have.
      const upgrading = await t.createUser({ email: 'upgrading@example.com', plan: null });
      await t.db.insert(subscriptions).values({ userId: upgrading.user.id, planId: gift.id, provider: 'manual', status: 'active' });
      await t.db
        .insert(subscriptions)
        .values({ userId: upgrading.user.id, planId: premium.id, provider: 'stripe', status: 'incomplete', createdAt: new Date(Date.now() + 1000) });

      const items = (await req('GET', '/admin/users', admin.token)).json<AdminUserPage>().items;
      const byEmail = (e: string) => items.find((u) => u.email === e)!;
      expect(byEmail('lapsed@example.com').subscription).toBeNull();
      expect(byEmail('upgrading@example.com').subscription).toMatchObject({ planName: 'Gift', status: 'active' });
      expect((await req('GET', '/auth/me', lapsed.token)).json().subscription).toBeNull();

      const lapsedDetail = (await req('GET', `/admin/users/${lapsed.user.id}`, admin.token)).json<AdminUserDetail>();
      expect(lapsedDetail.subscription).toBeNull();
      expect(lapsedDetail.subscriptions.map((s) => s.planName)).toEqual(['Gift']); // still in the history
      const upgradingDetail = (await req('GET', `/admin/users/${upgrading.user.id}`, admin.token)).json<AdminUserDetail>();
      expect(upgradingDetail.subscription).toMatchObject({ planName: 'Gift', status: 'active' });
      expect(upgradingDetail.subscriptions.map((s) => s.status)).toEqual(['incomplete', 'active']);
    });

    it('never exposes password hashes', async () => {
      const viewer = await t.createUser();
      const bodies = [
        (await req('GET', '/admin/users', admin.token)).body,
        (await req('GET', `/admin/users/${viewer.user.id}`, admin.token)).body,
        (await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { displayName: 'Hashless' })).body,
        (await req('POST', '/admin/users', admin.token, { email: 'fresh@example.com', password: 'a very good password' })).body,
      ];
      for (const body of bodies) {
        expect(body).not.toContain(viewer.user.passwordHash);
        expect(body).not.toMatch(/passwordHash|\$argon2/);
      }
    });

    it('searches email and display name case-insensitively, wildcards literal', async () => {
      await t.createUser({ email: 'alice@stream.test' });
      const bob = await t.createUser({ email: 'bob@example.com' });
      await t.db.update(users).set({ displayName: 'Bobby Tables' }).where(eq(users.id, bob.user.id));
      await t.createUser({ email: 'percent%sign@example.com' });

      const search = async (q: string) =>
        (await req('GET', `/admin/users?q=${encodeURIComponent(q)}`, admin.token)).json<AdminUserPage>().items.map((u) => u.email);
      expect(await search('ALICE')).toEqual(['alice@stream.test']);
      expect(await search('tables')).toEqual(['bob@example.com']);
      expect(await search('%')).toEqual(['percent%sign@example.com']);
      expect(await search('_')).toEqual([]);
      expect(await search('nobody')).toEqual([]);
    });

    it('filters by role and disabled state', async () => {
      const u = await t.createUser({ email: 'gone@example.com' });
      await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, u.user.id));
      const emails = async (qs: string) => (await req('GET', `/admin/users?${qs}`, admin.token)).json<AdminUserPage>().items.map((x) => x.email);
      expect(await emails('role=admin')).toEqual(['admin@example.com']);
      expect(await emails('disabled=true')).toEqual(['gone@example.com']);
      expect(await emails('disabled=false&role=user')).toEqual([]);
      expect((await req('GET', '/admin/users?role=root', admin.token)).statusCode).toBe(400);
    });

    it('paginates with an opaque cursor without gaps or duplicates', async () => {
      for (let i = 0; i < 5; i++) await t.createUser({ email: `page${i}@example.com`, plan: null });
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const qs: string = `limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const page: AdminUserPage = (await req('GET', `/admin/users?${qs}`, admin.token)).json();
        expect(page.total).toBe(7);
        seen.push(...page.items.map((u) => u.email));
        cursor = page.nextCursor;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen).toEqual(['page4', 'page3', 'page2', 'page1', 'page0', 'admin', 'owner'].map((p) => `${p}@example.com`));

      expect((await req('GET', '/admin/users?cursor=garbage', admin.token)).statusCode).toBe(400);
      expect((await req('GET', '/admin/users?limit=0', admin.token)).statusCode).toBe(400);
    });
  });

  describe('GET /admin/users/:id', () => {
    it('returns profiles, devices, subscription history, recent activity and live streams', async () => {
      const viewer = await t.createUser({ plan: { slug: 'basic', name: 'Basic' } });
      const premium = await t.createPlan({ slug: 'premium', name: 'Premium' });
      await t.db.update(subscriptions).set({ status: 'canceled', canceledAt: new Date() }).where(eq(subscriptions.userId, viewer.user.id));
      await t.db
        .insert(subscriptions)
        .values({ userId: viewer.user.id, planId: premium.id, provider: 'manual', status: 'active', grantedByUserId: admin.user.id, note: 'gift' });

      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, lib, { title: 'Show' }, { seasons: [2] });
      const movies = await seedLibrary(t, 'movies');
      const movie = await seedMovie(t, movies, { title: 'Movie' });
      for (let i = 0; i < 22; i++) await seedHistory(t, viewer.profileId, movie.title.id, { hoursAgo: 10 + i });
      await seedHistory(t, viewer.profileId, show.title.id, { episodeId: show.episodes[1]!.id, hoursAgo: 1 });
      await seedPlayback(t, viewer, movie.files[0]!);
      // Someone else's history never shows up.
      await seedHistory(t, owner.profileId, movie.title.id, { hoursAgo: 0.5 });

      const res = await req('GET', `/admin/users/${viewer.user.id}`, admin.token);
      expect(res.statusCode).toBe(200);
      const d = res.json<AdminUserDetail>();
      expect(d.id).toBe(viewer.user.id);
      expect(d.subscription).toMatchObject({ planName: 'Premium', provider: 'manual', status: 'active' });
      expect(d.subscriptions.map((s) => [s.planName, s.status])).toEqual([
        ['Premium', 'active'],
        ['Basic', 'canceled'],
      ]);
      expect(d.subscriptions[0]).toMatchObject({ note: 'gift', grantedBy: { id: admin.user.id, email: 'admin@example.com' } });
      expect(d.entitlements).toMatchObject({ active: true, planName: 'Premium', isStaff: false });
      expect(d.profiles).toHaveLength(1);
      expect(d.profiles[0]).toMatchObject({ id: viewer.profileId, hasPin: false, avatarUrl: expect.stringMatching(/\.svg$/) });
      expect(d.devices).toHaveLength(1);
      expect(d.devices[0]).toMatchObject({ id: viewer.deviceId, liveSessions: 1, revokedAt: null });
      expect(d.recentActivity).toHaveLength(20);
      expect(d.recentActivity[0]).toMatchObject({ title: 'Show', type: 'show', episodeLabel: 'S1:E2 · Episode 2' });
      expect(d.recentActivity[1]).toMatchObject({ title: 'Movie', episodeId: null, episodeLabel: null });
      expect(d.activeSessions.map((s) => s.titleName)).toEqual(['Movie']);
      expect(d.deviceCount).toBe(1);
      expect(d.profileCount).toBe(1);
    });

    it('404s for unknown users and 400s for malformed ids', async () => {
      expect((await req('GET', '/admin/users/00000000-0000-4000-8000-000000000000', admin.token)).statusCode).toBe(404);
      expect((await req('GET', '/admin/users/not-a-uuid', admin.token)).statusCode).toBe(400);
    });
  });

  describe('POST /admin/users', () => {
    it('creates an account with a default profile and an optional complimentary plan', async () => {
      const plan = await t.createPlan({ slug: 'family', name: 'Family' });
      const res = await req('POST', '/admin/users', admin.token, {
        email: '  New.Person@Example.com ',
        password: 'a very good password',
        displayName: 'New Person',
        planId: plan.id,
      });
      expect(res.statusCode).toBe(200);
      const created = res.json<AdminUser>();
      expect(created).toMatchObject({
        email: 'new.person@example.com',
        displayName: 'New Person',
        role: 'user',
        profileCount: 1,
        deviceCount: 0,
        subscription: { planName: 'Family', provider: 'manual', status: 'active' },
      });
      const row = await t.db.query.users.findFirst({ where: eq(users.id, created.id) });
      expect(await verifyPassword(row!.passwordHash, 'a very good password')).toBe(true);
      const [profile] = await t.db.select().from(profiles).where(eq(profiles.userId, created.id));
      expect(profile!.name).toBe('New Person');
      const [sub] = await t.db.select().from(subscriptions).where(eq(subscriptions.userId, created.id));
      expect(sub!.grantedByUserId).toBe(admin.user.id);

      // The new account can sign in.
      const login = await req('POST', '/auth/login', undefined, {
        email: 'new.person@example.com',
        password: 'a very good password',
        device: { name: 'Browser', platform: 'web' },
      });
      expect(login.statusCode).toBe(200);
    });

    it('validates input, rejects duplicates and unknown plans (nothing is created)', async () => {
      const bad = [
        { email: 'not-an-email', password: 'a very good password' },
        { email: 'x@example.com', password: 'short' },
        { email: 'x@example.com', password: 'a very good password', planId: 'nope' },
        { email: 'x@example.com', password: 'a very good password', extra: 1, role: 'superuser' },
      ];
      for (const body of bad) expect((await req('POST', '/admin/users', admin.token, body)).statusCode).toBe(400);

      const dup = await req('POST', '/admin/users', admin.token, { email: 'ADMIN@example.com', password: 'a very good password' });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('conflict');

      const unknownPlan = await req('POST', '/admin/users', admin.token, {
        email: 'x@example.com',
        password: 'a very good password',
        planId: '00000000-0000-4000-8000-000000000000',
      });
      expect(unknownPlan.statusCode).toBe(404);
      expect(await t.db.query.users.findFirst({ where: eq(users.email, 'x@example.com') })).toBeUndefined();
    });
  });

  describe('PATCH /admin/users/:id', () => {
    it('disabling a user revokes every session, stops streams and kills their tokens', async () => {
      const viewer = await t.createUser();
      const lib = await seedLibrary(t);
      const movie = await seedMovie(t, lib);
      const stream = await seedPlayback(t, viewer, movie.files[0]!);
      expect((await req('GET', '/auth/me', viewer.token)).statusCode).toBe(200);

      const res = await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { disabled: true });
      expect(res.statusCode).toBe(200);
      expect(res.json<AdminUser>()).toMatchObject({ disabled: true, disabledAt: expect.any(String), deviceCount: 0 });

      // The (still unexpired) access token is refused right away — no waiting for the session cache.
      expect((await req('GET', '/auth/me', viewer.token)).statusCode).toBe(401);
      const live = await t.db.select().from(sessions).where(eq(sessions.userId, viewer.user.id));
      expect(live.every((s) => s.revokedAt !== null)).toBe(true);
      const [ps] = await t.db.select().from(playbackSessions).where(eq(playbackSessions.id, stream.id));
      expect(ps).toMatchObject({ state: 'ended', endReason: 'account_disabled' });
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).active).toBe(false);

      // Login is refused while disabled; re-enabling lets them sign in again.
      const login = () =>
        req('POST', '/auth/login', undefined, { email: viewer.user.email, password: viewer.password, device: { name: 'B', platform: 'web' } });
      expect((await login()).json().error.code).toBe('account_disabled');
      const enabled = await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { disabled: false });
      expect(enabled.json<AdminUser>()).toMatchObject({ disabled: false, disabledAt: null });
      expect((await login()).statusCode).toBe(200);
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).active).toBe(true);
    });

    it('promotes and demotes (owner), renames, records the audit trail', async () => {
      const viewer = await t.createUser({ plan: null });
      const promoted = await req('PATCH', `/admin/users/${viewer.user.id}`, owner.token, { role: 'admin', displayName: 'Helper' });
      expect(promoted.json<AdminUser>()).toMatchObject({ role: 'admin', displayName: 'Helper' });
      // Staff are always entitled — the entitlement cache was dropped.
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).isStaff).toBe(true);

      const cleared = await req('PATCH', `/admin/users/${viewer.user.id}`, owner.token, { role: 'user', displayName: null });
      expect(cleared.json<AdminUser>()).toMatchObject({ role: 'user', displayName: null });
      expect((await t.app.services.entitlements.getForUser(viewer.user.id)).isStaff).toBe(false);

      // No-op patches change nothing and write no audit entry.
      expect((await req('PATCH', `/admin/users/${viewer.user.id}`, owner.token, { role: 'user' })).statusCode).toBe(200);

      const entries = await t.db.select().from(auditLog).where(eq(auditLog.targetId, viewer.user.id)).orderBy(auditLog.createdAt);
      expect(entries.map((e) => e.action)).toEqual(['admin.user.update', 'admin.user.update']);
      expect(JSON.parse(entries[0]!.meta!)).toMatchObject({
        changes: { role: { from: 'user', to: 'admin' }, displayName: { from: viewer.user.displayName, to: 'Helper' } },
      });
      expect(entries[0]!.actorUserId).toBe(owner.user.id);
    });

    it('refuses (409) when the account changed role between the permission check and the write', async () => {
      // Simulate the race: the permission check sees a regular user, but the owner promoted them meanwhile.
      const target = await t.createUser({ plan: null });
      await t.db.update(users).set({ role: 'admin' }).where(eq(users.id, target.user.id));
      const stale = { ...target.user, role: 'user' as const };
      const { passwordHash: _hash, ...staleWithoutHash } = stale;
      vi.spyOn(t.app.db.query.users, 'findFirst').mockResolvedValueOnce(staleWithoutHash as never);

      const res = await req('PATCH', `/admin/users/${target.user.id}`, admin.token, { disabled: true });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('conflict');
      const row = await t.db.query.users.findFirst({ where: eq(users.id, target.user.id) });
      expect(row).toMatchObject({ role: 'admin', disabledAt: null });
      // Nothing was revoked either (the write is atomic).
      const live = await t.db.select().from(sessions).where(eq(sessions.userId, target.user.id));
      expect(live.every((s) => s.revokedAt === null)).toBe(true);

      vi.spyOn(t.app.db.query.users, 'findFirst').mockResolvedValueOnce(staleWithoutHash as never);
      expect((await req('DELETE', `/admin/users/${target.user.id}`, admin.token)).statusCode).toBe(409);
      expect(await t.db.query.users.findFirst({ where: eq(users.id, target.user.id) })).toBeDefined();
    });

    it('404s for unknown users and validates the body', async () => {
      expect((await req('PATCH', '/admin/users/00000000-0000-4000-8000-000000000000', admin.token, { disabled: true })).statusCode).toBe(404);
      const viewer = await t.createUser();
      expect((await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { disabled: 'yes' })).statusCode).toBe(400);
      expect((await req('PATCH', `/admin/users/${viewer.user.id}`, admin.token, { displayName: '' })).statusCode).toBe(400);
    });
  });

  describe('DELETE /admin/users/:id', () => {
    it('deletes the account (ending its subscription and streams) and logs it', async () => {
      const viewer = await t.createUser({ email: 'leaving@example.com' });
      const lib = await seedLibrary(t);
      const movie = await seedMovie(t, lib);
      await seedPlayback(t, viewer, movie.files[0]!);

      const res = await req('DELETE', `/admin/users/${viewer.user.id}`, admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
      expect(await t.db.query.users.findFirst({ where: eq(users.id, viewer.user.id) })).toBeUndefined();
      expect((await req('GET', '/auth/me', viewer.token)).statusCode).toBe(401);

      const actions = (await t.db.select().from(auditLog).where(eq(auditLog.targetId, viewer.user.id))).map((e) => e.action).sort();
      expect(actions).toEqual(['admin.user.delete', 'subscription.revoke']);
      expect((await req('DELETE', `/admin/users/${viewer.user.id}`, admin.token)).statusCode).toBe(404);
    });

    it('only the owner deletes admins', async () => {
      const other = await t.createUser({ role: 'admin', plan: null });
      expect((await req('DELETE', `/admin/users/${other.user.id}`, admin.token)).statusCode).toBe(403);
      expect((await req('DELETE', `/admin/users/${other.user.id}`, owner.token)).statusCode).toBe(200);
    });
  });
});
