import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, invites, subscriptions, users } from '../../db/schema';
import { sha256 } from '../../lib/crypto';

const PASSWORD = 'correct horse battery';
const device = { name: 'Phone', platform: 'ios' };

describe('access: invite links', () => {
  let t: TestContext;
  let owner: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null });
    vi.spyOn(t.app.services.playback, 'stopUserSessions').mockResolvedValue(undefined);
  });

  const asOwner = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    t.app.inject({ method, url: `/api/v1${url}`, headers: t.bearer(owner.accountToken), ...(payload ? { payload } : {}) });
  const makeInvite = async (payload: object) => {
    const res = await asOwner('POST', '/admin/invites', payload);
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as { invite: { id: string; status: string; uses: number }; code: string; url: string };
  };
  const register = (email: string, inviteCode?: string) =>
    t.app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: PASSWORD, device, ...(inviteCode ? { inviteCode } : {}) } });
  const preview = (code: string) => t.app.inject({ method: 'GET', url: `/api/v1/invites/${code}` });
  const accessOf = async (email: string) => {
    const [user] = await t.db.select().from(users).where(eq(users.email, email));
    return t.app.services.entitlements.getForUser(user!.id);
  };

  it('makes a link shown once (only a hash is stored) and lists it', async () => {
    const plan = await t.createPlan({ slug: 'family', name: 'Family' });
    const created = await makeInvite({ planId: plan.id, note: 'Mom', maxUses: 2, expiresInDays: 7, accessDays: 30 });
    expect(created.url).toBe(`http://localhost:8080/invite/${created.code}`);
    expect(created.code).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(created.invite).toMatchObject({ note: 'Mom', planName: 'Family', maxUses: 2, uses: 0, accessDays: 30, status: 'active' });

    const [row] = await t.db.select().from(invites);
    expect(row!.codeHash).toBe(sha256(created.code));
    expect(JSON.stringify(row)).not.toContain(created.code);

    const list = (await asOwner('GET', '/admin/invites')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: created.invite.id, createdBy: { id: owner.user.id }, status: 'active' });
    expect(list[0]).not.toHaveProperty('code');
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'invite.create'))).toHaveLength(1);
  });

  it('only admins manage invites; inactive levels cannot be invited to', async () => {
    const viewer = await t.createUser({ plan: null });
    const plan = await t.createPlan({ slug: 'old', isActive: false });
    const asViewer = await t.app.inject({ method: 'GET', url: '/api/v1/admin/invites', headers: t.bearer(viewer.accountToken) });
    expect(asViewer.statusCode).toBe(403);
    expect((await asOwner('POST', '/admin/invites', { planId: plan.id })).statusCode).toBe(400);
    expect((await asOwner('POST', '/admin/invites', { planId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await asOwner('POST', '/admin/invites', { planId: plan.id, maxUses: 0 })).statusCode).toBe(400);
  });

  it('previews a usable link publicly, and gives one answer for every link that cannot be used', async () => {
    await t.app.services.settings.set('server.name', 'Rivera Cinema');
    const plan = await t.createPlan({ slug: 'friends', name: 'Friends' });
    const ok = await makeInvite({ planId: plan.id, accessDays: 90 });
    const res = await preview(ok.code);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ serverName: 'Rivera Cinema', planName: 'Friends', accessDays: 90 });

    const revoked = await makeInvite({ planId: plan.id });
    await asOwner('DELETE', `/admin/invites/${revoked.invite.id}`);
    const expired = await makeInvite({ planId: plan.id });
    await t.db.update(invites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invites.id, expired.invite.id));
    const usedUp = await makeInvite({ planId: plan.id });
    await t.db.update(invites).set({ uses: 1 }).where(eq(invites.id, usedUp.invite.id));
    const deactivated = await t.createPlan({ slug: 'later-off' });
    const offLevel = await makeInvite({ planId: deactivated.id });
    await t.app.inject({ method: 'PATCH', url: `/api/v1/admin/plans/${deactivated.id}`, headers: t.bearer(owner.accountToken), payload: { isActive: false } });

    for (const code of [revoked.code, expired.code, usedUp.code, offLevel.code, 'NoSuchCodeAtAll1234']) {
      const bad = await preview(code);
      expect(bad.statusCode, code).toBe(404);
      expect(bad.json().error.code).toBe('invite_invalid');
    }
    expect((await preview('bad!code')).statusCode).toBe(400);

    const statuses = Object.fromEntries((await asOwner('GET', '/admin/invites')).json().map((i: { id: string; status: string }) => [i.id, i.status]));
    expect(statuses).toMatchObject({ [revoked.invite.id]: 'revoked', [expired.invite.id]: 'expired', [usedUp.invite.id]: 'used_up', [ok.invite.id]: 'active' });
  });

  describe('signing up', () => {
    it('sign-ups are closed by default: only people with an invite link can join', async () => {
      const closed = await register('stranger@example.com');
      expect(closed.statusCode).toBe(403);
      expect(closed.json().error.message).toMatch(/invite link/);

      const plan = await t.createPlan({ slug: 'family', maxStreams: 4 });
      const { code, invite } = await makeInvite({ planId: plan.id, note: 'Aunt Rosa', accessDays: 30 });
      const res = await register('rosa@example.com', code);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().user.role).toBe('user');

      const ent = await accessOf('rosa@example.com');
      expect(ent).toMatchObject({ active: true, planId: plan.id, maxStreams: 4 });
      const [sub] = await t.db.select().from(subscriptions).where(eq(subscriptions.planId, plan.id));
      expect(sub).toMatchObject({ provider: 'manual', status: 'active', inviteId: invite.id, note: 'Joined with the invite link “Aunt Rosa”' });
      const days = (sub!.currentPeriodEnd!.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);

      // A personal link works once.
      const again = await register('someone-else@example.com', code);
      expect(again.statusCode).toBe(404);
      expect(again.json().error.code).toBe('invite_invalid');
      expect(await t.db.select().from(users).where(eq(users.email, 'someone-else@example.com'))).toHaveLength(0);
      expect((await t.db.select().from(invites))[0]!.uses).toBe(1);
    });

    it('an unusable link refuses the sign-up even while sign-ups are open', async () => {
      await t.app.services.settings.set('registration.open', true);
      const res = await register('x@example.com', 'NoSuchCodeAtAll1234');
      expect(res.statusCode).toBe(404);
      expect(await t.db.select().from(users).where(eq(users.email, 'x@example.com'))).toHaveLength(0);
    });

    it('open sign-ups get the default level, or no access until an admin gives one', async () => {
      await t.app.services.settings.set('registration.open', true);
      expect((await register('early@example.com')).statusCode).toBe(200);
      expect(await accessOf('early@example.com')).toMatchObject({ active: false });

      const level = await t.createPlan({ slug: 'guests', isDefault: true, maxStreams: 1 });
      expect((await register('later@example.com')).statusCode).toBe(200);
      expect(await accessOf('later@example.com')).toMatchObject({ active: true, planId: level.id, maxStreams: 1 });
      const [sub] = await t.db.select().from(subscriptions).where(eq(subscriptions.planId, level.id));
      expect(sub!.provider).toBe('free');
    });

    it('two people racing for the last seat: exactly one gets it', async () => {
      const plan = await t.createPlan({ slug: 'family' });
      const { code } = await makeInvite({ planId: plan.id, maxUses: 1 });
      const results = await Promise.all(['a', 'b', 'c', 'd'].map((n) => register(`${n}@example.com`, code)));
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 404, 404, 404]);
      expect((await t.db.select().from(invites))[0]!.uses).toBe(1);
      expect(await t.db.select().from(subscriptions)).toHaveLength(1);
    });

    it('a shared link takes several people, up to its limit', async () => {
      const plan = await t.createPlan({ slug: 'cousins' });
      const { code, invite } = await makeInvite({ planId: plan.id, maxUses: 2, accessDays: null });
      expect((await register('one@example.com', code)).statusCode).toBe(200);
      expect((await register('two@example.com', code)).statusCode).toBe(200);
      expect((await register('three@example.com', code)).statusCode).toBe(404);
      const [listed] = (await asOwner('GET', '/admin/invites')).json();
      expect(listed).toMatchObject({ id: invite.id, uses: 2, status: 'used_up' });
      const [sub] = await t.db.select().from(subscriptions).limit(1);
      expect(sub!.currentPeriodEnd).toBeNull();
    });
  });

  describe('signed in', () => {
    const redeem = (token: string, code: string) =>
      t.app.inject({ method: 'POST', url: '/api/v1/invites/redeem', headers: t.bearer(token), payload: { code } });

    it('replaces the access the account had', async () => {
      const viewer = await t.createUser({ plan: 'friends' });
      const family = await t.createPlan({ slug: 'family', name: 'Family' });
      const { code } = await makeInvite({ planId: family.id });
      const res = await redeem(viewer.accountToken, code);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ provider: 'manual', plan: { name: 'Family' } });
      const rows = await t.db.select().from(subscriptions).where(eq(subscriptions.userId, viewer.user.id));
      expect(rows.filter((r) => r.status === 'active').map((r) => r.planId)).toEqual([family.id]);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'invite.redeem'))).toHaveLength(1);
      expect((await redeem(viewer.accountToken, code)).statusCode).toBe(404);
    });

    it('owners and admins do not use up a seat; kids profiles cannot redeem', async () => {
      const plan = await t.createPlan({ slug: 'family' });
      const { code } = await makeInvite({ planId: plan.id });
      expect((await redeem(owner.accountToken, code)).statusCode).toBe(409);

      const parent = await t.createUser({ plan: null, profile: { isKids: true, maturityLevel: 7 } });
      expect((await redeem(parent.token, code)).statusCode).toBe(403);
      expect((await t.db.select().from(invites))[0]!.uses).toBe(0);
      expect((await t.app.inject({ method: 'POST', url: '/api/v1/invites/redeem', payload: { code } })).statusCode).toBe(401);
    });
  });

  it('revoking a link keeps the access of people who joined with it', async () => {
    const plan = await t.createPlan({ slug: 'family' });
    const { code, invite } = await makeInvite({ planId: plan.id, maxUses: 5 });
    expect((await register('joined@example.com', code)).statusCode).toBe(200);
    expect((await asOwner('DELETE', `/admin/invites/${invite.id}`)).statusCode).toBe(200);
    expect((await asOwner('DELETE', `/admin/invites/${invite.id}`)).statusCode).toBe(200); // idempotent
    expect((await asOwner('DELETE', '/admin/invites/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await register('late@example.com', code)).statusCode).toBe(404);
    expect(await accessOf('joined@example.com')).toMatchObject({ active: true });
  });
});
