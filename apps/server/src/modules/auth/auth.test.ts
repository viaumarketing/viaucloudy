import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthTokens, Me } from '@vyntrix/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, devices, passwordResetTokens, profiles, sessions, users } from '../../db/schema';
import { sha256 } from '../../lib/crypto';
import { verifyPassword } from '../../lib/passwords';
import { PASSWORD_RESET_RESEND_COOLDOWN_MS, settlePasswordResetWork } from './password';
import { REFRESH_REUSE_GRACE_MS } from './sessions';

const PASSWORD = 'correct horse battery';
const phone = { name: 'Pixel 9', platform: 'android', appVersion: '1.2.3' } as const;
const tv = { name: 'Living room TV', platform: 'android_tv' } as const;

describe('auth module', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    // Sign-ups are closed by default (people join with invite links); these tests exercise open sign-ups.
    await t.app.services.settings.set('registration.open', true);
  });

  const post = async (url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await t.app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object, headers });
    // The reset link is issued and mailed after the response (constant-time answer): wait for it.
    if (url === '/auth/password/forgot') await settlePasswordResetWork(t.app);
    return res;
  };
  const get = (url: string, token?: string) =>
    t.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: token ? t.bearer(token) : {} });

  async function register(email = 'alice@example.com', extra: Record<string, unknown> = {}) {
    const res = await post('/auth/register', { email, password: PASSWORD, device: phone, ...extra });
    return res;
  }

  async function login(email: string, password = PASSWORD, device: object = phone, headers: Record<string, string> = {}) {
    return post('/auth/login', { email, password, device }, headers);
  }

  describe('register', () => {
    it('makes the first account the owner, with a default profile, device and session', async () => {
      const res = await register('  Alice@Example.COM ', { displayName: 'Alice' });
      expect(res.statusCode).toBe(200);
      const body = res.json<AuthTokens>();
      expect(body.user).toMatchObject({ email: 'alice@example.com', displayName: 'Alice', role: 'owner' });
      expect(body.refreshToken).toEqual(expect.any(String));
      expect(body.expiresIn).toBe(900);
      expect(body.profileId).toEqual(expect.any(String));

      const profileRows = await t.db.select().from(profiles).where(eq(profiles.userId, body.user.id));
      expect(profileRows).toHaveLength(1);
      expect(profileRows[0]).toMatchObject({ id: body.profileId, name: 'Alice', isKids: false, maturityLevel: 18 });
      const deviceRows = await t.db.select().from(devices).where(eq(devices.userId, body.user.id));
      expect(deviceRows).toEqual([expect.objectContaining({ name: 'Pixel 9', platform: 'android', appVersion: '1.2.3' })]);
      const [session] = await t.db.select().from(sessions).where(eq(sessions.userId, body.user.id));
      expect(session!.refreshTokenHash).toBe(sha256(body.refreshToken!));
      // 30-day session for phones
      expect(session!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
      expect(session!.expiresAt.getTime() - Date.now()).toBeLessThan(31 * 86_400_000);

      const [user] = await t.db.select().from(users).where(eq(users.id, body.user.id));
      expect(user!.passwordHash).not.toContain(PASSWORD);
      expect(await verifyPassword(user!.passwordHash, PASSWORD)).toBe(true);

      const audit = await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.register'));
      expect(audit).toHaveLength(1);

      // The returned access token works and carries the default profile.
      const me = await get('/auth/me', body.accessToken);
      expect(me.statusCode).toBe(200);
      expect(me.json<Me>().profile?.id).toBe(body.profileId);
    });

    it('names the default profile after the email local part when no display name is given', async () => {
      const res = await register('bob.smith@example.com');
      const [p] = await t.db.select().from(profiles).where(eq(profiles.userId, res.json<AuthTokens>().user.id));
      expect(p!.name).toBe('bob.smith');
    });

    it("gives the default profile the server's default language", async () => {
      await t.app.services.settings.set('metadata.language', 'de');
      const res = await register('hans@example.com');
      const [p] = await t.db.select().from(profiles).where(eq(profiles.userId, res.json<AuthTokens>().user.id));
      expect(p!.language).toBe('de');
    });

    it('makes later accounts regular users and rejects duplicate emails with 409', async () => {
      await register('owner@example.com');
      const second = await register('second@example.com');
      expect(second.json<AuthTokens>().user.role).toBe('user');
      const dup = await register('SECOND@example.com');
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('conflict');
    });

    it('rejects registration when closed (the default), except for the very first account', async () => {
      await t.app.services.settings.reset(['registration.open']);
      const first = await register('owner@example.com');
      expect(first.statusCode).toBe(200);
      expect(first.json<AuthTokens>().user.role).toBe('owner');
      const second = await register('late@example.com');
      expect(second.statusCode).toBe(403);
      expect(second.json().error.code).toBe('forbidden');
    });

    it('only lets one of several concurrent first registrations become owner', async () => {
      const results = await Promise.all(['a', 'b', 'c'].map((n) => register(`${n}@example.com`)));
      const roles = results.map((r) => r.json<AuthTokens>().user.role).sort();
      expect(roles).toEqual(['owner', 'user', 'user']);
    });

    it('validates email, password length and device', async () => {
      expect((await register('not-an-email')).statusCode).toBe(400);
      expect((await post('/auth/register', { email: 'x@example.com', password: 'short', device: phone })).json().error.code).toBe(
        'validation_failed',
      );
      expect((await post('/auth/register', { email: 'x@example.com', password: PASSWORD })).statusCode).toBe(400);
      expect(
        (await post('/auth/register', { email: 'x@example.com', password: PASSWORD, device: { name: 'X', platform: 'toaster' } }))
          .statusCode,
      ).toBe(400);
    });
  });

  describe('login', () => {
    it('signs in with normalised email, creates a new device session without a profile', async () => {
      await register('alice@example.com');
      const res = await login(' ALICE@example.com ', PASSWORD, tv);
      expect(res.statusCode).toBe(200);
      const body = res.json<AuthTokens>();
      expect(body.profileId).toBeNull();
      expect(body.user.email).toBe('alice@example.com');
      const [user] = await t.db.select().from(users).where(eq(users.id, body.user.id));
      expect(user!.lastLoginAt).toBeInstanceOf(Date);
      // TV sessions last 90 days
      const [session] = await t.db.select().from(sessions).where(eq(sessions.refreshTokenHash, sha256(body.refreshToken!)));
      expect(session!.expiresAt.getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.login'))).toHaveLength(1);
    });

    it('answers the same generic error for unknown email and wrong password', async () => {
      await register('alice@example.com');
      const wrong = await login('alice@example.com', 'wrong password');
      const unknown = await login('nobody@example.com');
      for (const res of [wrong, unknown]) {
        expect(res.statusCode).toBe(401);
        expect(res.json().error).toMatchObject({ code: 'invalid_credentials', message: 'Incorrect email or password' });
      }
    });

    it('rejects disabled accounts with 403 account_disabled (only after a correct password)', async () => {
      const { user } = await t.createUser({ email: 'disabled@example.com' });
      await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, user.id));
      expect((await login('disabled@example.com', 'nope nope nope')).json().error.code).toBe('invalid_credentials');
      const res = await login('disabled@example.com', 'correct horse battery');
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('account_disabled');
    });
  });

  describe('refresh tokens', () => {
    it('rotates on every use, keeps the selected profile and slides the expiry', async () => {
      const reg = (await register()).json<AuthTokens>();
      const [before] = await t.db.select().from(sessions).where(eq(sessions.refreshTokenHash, sha256(reg.refreshToken!)));
      await t.db
        .update(sessions)
        .set({ expiresAt: new Date(Date.now() + 86_400_000) })
        .where(eq(sessions.id, before!.id));

      const res = await post('/auth/refresh', { refreshToken: reg.refreshToken });
      expect(res.statusCode).toBe(200);
      const next = res.json<AuthTokens>();
      expect(next.refreshToken).toBeDefined();
      expect(next.refreshToken).not.toBe(reg.refreshToken);
      expect(next.profileId).toBe(reg.profileId);
      const claims = await t.app.services.tokens.verifyAccess(next.accessToken);
      expect(claims).toMatchObject({ sub: reg.user.id, sid: before!.id, pid: reg.profileId });

      const [after] = await t.db.select().from(sessions).where(eq(sessions.id, before!.id));
      expect(after!.refreshTokenHash).toBe(sha256(next.refreshToken!));
      expect(after!.previousTokenHash).toBe(sha256(reg.refreshToken!));
      expect(after!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

      // and the new token rotates again
      const third = await post('/auth/refresh', { refreshToken: next.refreshToken });
      expect(third.statusCode).toBe(200);
    });

    it('detects reuse of a rotated token, revokes the session and rejects every token of it', async () => {
      const reg = (await register()).json<AuthTokens>();
      const rotated = (await post('/auth/refresh', { refreshToken: reg.refreshToken })).json<AuthTokens>();
      // The replay comes later than the benign-race grace window.
      await t.db
        .update(sessions)
        .set({ lastUsedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) })
        .where(eq(sessions.refreshTokenHash, sha256(rotated.refreshToken!)));

      // Attacker (or a stale client) replays the old token.
      const replay = await post('/auth/refresh', { refreshToken: reg.refreshToken });
      expect(replay.statusCode).toBe(401);
      expect(replay.json().error.code).toBe('unauthorized');

      // The legitimate, newest token is now dead too…
      expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(401);
      // …and so is the access token of that session.
      expect((await get('/auth/me', rotated.accessToken)).statusCode).toBe(401);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'session.token_reuse'))).toHaveLength(1);
    });

    it('treats a replay right after rotation as a benign race (lost response / two tabs), not theft', async () => {
      const reg = (await register()).json<AuthTokens>();
      const first = (await post('/auth/refresh', { refreshToken: reg.refreshToken })).json<AuthTokens>();
      const [rotatedAt] = await t.db.select({ at: sessions.lastUsedAt }).from(sessions).where(eq(sessions.userId, reg.user.id));

      // The client never saw `first` (response lost) and retries with the token it still has.
      const retry = await post('/auth/refresh', { refreshToken: reg.refreshToken });
      expect(retry.statusCode).toBe(200);
      const second = retry.json<AuthTokens>();
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect(second.profileId).toBe(reg.profileId);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'session.token_reuse'))).toHaveLength(0);

      // The session lives on with the newest token; the superseded one is simply unknown now.
      expect((await get('/auth/me', second.accessToken)).statusCode).toBe(200);
      expect((await post('/auth/refresh', { refreshToken: first.refreshToken })).statusCode).toBe(401);

      // Re-rotating does not move the window's anchor, so replaying the old token cannot keep it open forever…
      const [afterRetry] = await t.db.select({ at: sessions.lastUsedAt }).from(sessions).where(eq(sessions.userId, reg.user.id));
      expect(afterRetry!.at.getTime()).toBe(rotatedAt!.at.getTime());
      // …and once the window has passed, the same replay is theft: the whole session dies.
      await t.db
        .update(sessions)
        .set({ lastUsedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) })
        .where(eq(sessions.userId, reg.user.id));
      expect((await post('/auth/refresh', { refreshToken: reg.refreshToken })).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: second.refreshToken })).statusCode).toBe(401);
      expect((await get('/auth/me', second.accessToken)).statusCode).toBe(401);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'session.token_reuse'))).toHaveLength(1);
    });

    it('treats a grace-window replay from another client as theft (no silent take-over of the session)', async () => {
      const reg = (await register()).json<AuthTokens>();
      const refreshAs = (token: string, ua: string, ip: string) =>
        t.app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          payload: { refreshToken: token },
          headers: { 'user-agent': ua },
          remoteAddress: ip,
        });
      // The victim rotates T0 → T1.
      const victim = await refreshAs(reg.refreshToken!, 'VictimApp/1.0', '198.51.100.10');
      expect(victim.statusCode).toBe(200);
      const t1 = victim.json<AuthTokens>();

      // An attacker holding a copy of T0 replays it within the window, from another client.
      const otherUa = await refreshAs(reg.refreshToken!, 'curl/8.5', '198.51.100.10');
      expect(otherUa.statusCode).toBe(401);
      const [session] = await t.db.select().from(sessions).where(eq(sessions.userId, reg.user.id));
      expect(session!.revokedAt).not.toBeNull();
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'session.token_reuse'))).toHaveLength(1);
      // The session is dead for both holders.
      expect((await post('/auth/refresh', { refreshToken: t1.refreshToken })).statusCode).toBe(401);
      expect((await get('/auth/me', t1.accessToken)).statusCode).toBe(401);

      // Same rule for another address with the same user agent.
      const reg2 = (await login('alice@example.com')).json<AuthTokens>();
      expect((await refreshAs(reg2.refreshToken!, 'VictimApp/1.0', '198.51.100.10')).statusCode).toBe(200);
      expect((await refreshAs(reg2.refreshToken!, 'VictimApp/1.0', '203.0.113.99')).statusCode).toBe(401);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'session.token_reuse'))).toHaveLength(2);

      // The client that rotated may still retry within the window (lost response / second tab).
      const reg3 = (await login('alice@example.com')).json<AuthTokens>();
      expect((await refreshAs(reg3.refreshToken!, 'VictimApp/1.0', '198.51.100.10')).statusCode).toBe(200);
      expect((await refreshAs(reg3.refreshToken!, 'VictimApp/1.0', '198.51.100.10')).statusCode).toBe(200);
    });

    it('lets concurrent refreshes with the same token all succeed and keeps exactly one live token', async () => {
      const reg = (await register()).json<AuthTokens>();
      const results = await Promise.all([1, 2, 3].map(() => post('/auth/refresh', { refreshToken: reg.refreshToken })));
      expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
      const [session] = await t.db.select().from(sessions).where(eq(sessions.userId, reg.user.id));
      expect(session!.revokedAt).toBeNull();
      const tokens = results.map((r) => r.json<AuthTokens>().refreshToken!);
      expect(tokens.filter((tok) => sha256(tok) === session!.refreshTokenHash)).toHaveLength(1);
    });

    it('does not re-rotate a token of a revoked session within the grace window', async () => {
      const reg = (await register()).json<AuthTokens>();
      const rotated = (await post('/auth/refresh', { refreshToken: reg.refreshToken })).json<AuthTokens>();
      await post('/auth/logout', {}, t.bearer(rotated.accessToken));
      expect((await post('/auth/refresh', { refreshToken: reg.refreshToken })).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(401);
    });

    it('rejects unknown, expired, revoked and missing tokens and disabled users', async () => {
      expect((await post('/auth/refresh', { refreshToken: 'garbage' })).statusCode).toBe(401);
      expect((await post('/auth/refresh', {})).statusCode).toBe(401);
      expect((await post('/auth/refresh')).statusCode).toBe(401);

      const reg = (await register()).json<AuthTokens>();
      const hash = sha256(reg.refreshToken!);
      await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.refreshTokenHash, hash));
      expect((await post('/auth/refresh', { refreshToken: reg.refreshToken })).statusCode).toBe(401);

      const l = (await login('alice@example.com')).json<AuthTokens>();
      await t.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.refreshTokenHash, sha256(l.refreshToken!)));
      expect((await post('/auth/refresh', { refreshToken: l.refreshToken })).statusCode).toBe(401);

      const l2 = (await login('alice@example.com')).json<AuthTokens>();
      await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, l2.user.id));
      const disabled = await post('/auth/refresh', { refreshToken: l2.refreshToken });
      expect(disabled.statusCode).toBe(403);
      expect(disabled.json().error.code).toBe('account_disabled');
    });

    it('updates device last seen / ip on refresh', async () => {
      const reg = (await register()).json<AuthTokens>();
      const old = new Date(Date.now() - 3_600_000);
      await t.db.update(devices).set({ lastSeenAt: old, lastIp: null }).where(eq(devices.userId, reg.user.id));
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken: reg.refreshToken },
        remoteAddress: '10.1.2.3',
      });
      const [d] = await t.db.select().from(devices).where(eq(devices.userId, reg.user.id));
      expect(d!.lastSeenAt.getTime()).toBeGreaterThan(old.getTime());
      expect(d!.lastIp).toBe('10.1.2.3');
    });
  });

  describe('web cookie mode', () => {
    const web = { 'x-client': 'web' };
    const cookieOf = (res: { cookies: Array<{ name: string; value: string; path?: string }> }) =>
      res.cookies.find((c) => c.name === 'vc_refresh');

    it('keeps the refresh token in an httpOnly cookie and out of the JSON body', async () => {
      await register();
      const res = await login('alice@example.com', PASSWORD, { name: 'Firefox', platform: 'web' }, web);
      expect(res.statusCode).toBe(200);
      expect(res.json<AuthTokens>().refreshToken).toBeUndefined();
      const cookie = res.cookies.find((c) => c.name === 'vc_refresh')!;
      expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/api/v1/auth', maxAge: 30 * 86_400 });
      expect(cookie.secure).toBeFalsy(); // PUBLIC_URL is http:// in tests

      // Refresh reads the cookie and rotates it.
      const refreshed = await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: {},
        headers: web,
        cookies: { vc_refresh: cookie.value },
      });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json<AuthTokens>().refreshToken).toBeUndefined();
      const rotated = cookieOf(refreshed)!;
      expect(rotated.value).not.toBe(cookie.value);

      // Without the X-Client header the cookie is ignored (CSRF hardening).
      const noHeader = await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: {},
        cookies: { vc_refresh: rotated.value },
      });
      expect(noHeader.statusCode).toBe(401);

      // Logout clears the cookie.
      const logout = await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        payload: {},
        headers: { ...web, ...t.bearer(refreshed.json<AuthTokens>().accessToken) },
      });
      expect(logout.statusCode).toBe(200);
      const cleared = cookieOf(logout)!;
      expect(cleared.value).toBe('');
      expect(cleared.path).toBe('/api/v1/auth');
      const afterLogout = await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: {},
        headers: web,
        cookies: { vc_refresh: rotated.value },
      });
      expect(afterLogout.statusCode).toBe(401);
    });

    it('survives two tabs refreshing with the same cookie at once', async () => {
      await register();
      const res = await login('alice@example.com', PASSWORD, { name: 'Firefox', platform: 'web' }, web);
      const cookie = cookieOf(res)!.value;
      const refresh = (value: string) =>
        t.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: {}, headers: web, cookies: { vc_refresh: value } });
      const [tabA, tabB] = await Promise.all([refresh(cookie), refresh(cookie)]);
      expect([tabA.statusCode, tabB.statusCode]).toEqual([200, 200]);
      // The browser keeps whichever Set-Cookie arrived last; the session's current token is one of them and works.
      const [session] = await t.db
        .select()
        .from(sessions)
        .where(and(eq(sessions.previousTokenHash, sha256(cookie)), isNull(sessions.revokedAt)));
      const live = [cookieOf(tabA)!.value, cookieOf(tabB)!.value].find((v) => sha256(v) === session!.refreshTokenHash)!;
      expect((await refresh(live)).statusCode).toBe(200);
    });

    it('marks the cookie Secure when PUBLIC_URL is https', async () => {
      const secure = await createTestContext({ config: { publicUrl: 'https://watch.example.com' } });
      try {
        const res = await secure.app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email: 'sec@example.com', password: PASSWORD, device: { name: 'Safari', platform: 'web' } },
          headers: web,
        });
        expect(res.statusCode).toBe(200);
        expect(res.cookies.find((c) => c.name === 'vc_refresh')!.secure).toBe(true);
      } finally {
        await secure.close();
      }
    });
  });

  describe('logout', () => {
    it('revokes the current session and device only', async () => {
      await register();
      const a = (await login('alice@example.com')).json<AuthTokens>();
      const b = (await login('alice@example.com', PASSWORD, tv)).json<AuthTokens>();
      const res = await post('/auth/logout', {}, t.bearer(a.accessToken));
      expect(res.json()).toEqual({ ok: true });
      expect((await get('/auth/me', a.accessToken)).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: a.refreshToken })).statusCode).toBe(401);
      expect((await get('/auth/me', b.accessToken)).statusCode).toBe(200);
      const claims = await t.app.services.tokens.verifyAccess(a.accessToken);
      const [device] = await t.db.select().from(devices).where(eq(devices.id, claims.did));
      expect(device!.revokedAt).toBeInstanceOf(Date);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.logout'))).toHaveLength(1);
    });

    it('requires authentication', async () => {
      expect((await post('/auth/logout', {})).statusCode).toBe(401);
    });
  });

  describe('me', () => {
    it('returns user, selected profile, subscription and entitlements', async () => {
      const u = await t.createUser({ plan: { slug: 'premium', name: 'Premium', maxStreams: 4, maxProfiles: 5, maxQuality: '2160p' } });
      const res = await get('/auth/me', u.token);
      expect(res.statusCode).toBe(200);
      const me = res.json<Me>();
      expect(me.user).toMatchObject({ id: u.user.id, email: u.user.email, role: 'user' });
      expect(me.profile).toMatchObject({ id: u.profileId, hasPin: false, avatarUrl: '/api/v1/profiles/avatars/avatar-01.svg' });
      expect(me.subscription).toMatchObject({ status: 'active', provider: 'manual', plan: { slug: 'premium', maxStreams: 4 } });
      expect(me.entitlements).toEqual({
        active: true,
        planName: 'Premium',
        maxStreams: 4,
        maxProfiles: 5,
        maxQuality: '2160p',
        downloadsEnabled: false,
        isStaff: false,
      });
      expect(me.deviceId).toBe(u.deviceId);
    });

    it('returns null profile/subscription for a fresh account token without a plan', async () => {
      const u = await t.createUser({ plan: null });
      const me = (await get('/auth/me', u.accountToken)).json<Me>();
      expect(me.profile).toBeNull();
      expect(me.subscription).toBeNull();
      expect(me.entitlements).toMatchObject({ active: false, maxProfiles: 1, isStaff: false });
    });

    it('requires a valid access token', async () => {
      expect((await get('/auth/me')).statusCode).toBe(401);
      expect((await get('/auth/me', 'not-a-jwt')).statusCode).toBe(401);
    });
  });

  describe('password reset', () => {
    it('emails a single-use 1h link and revokes every session on reset', async () => {
      await register('alice@example.com');
      const other = (await login('alice@example.com')).json<AuthTokens>();
      t.app.services.mailer.outbox.length = 0;

      const res = await post('/auth/password/forgot', { email: 'ALICE@example.com' });
      expect(res.json()).toEqual({ ok: true });
      const mail = t.app.services.mailer.outbox.at(-1)!;
      expect(mail.to).toBe('alice@example.com');
      const match = /http:\/\/localhost:8080\/reset-password\?token=([\w-]+)/.exec(mail.text);
      expect(match).not.toBeNull();
      const token = decodeURIComponent(match![1]!);
      const [row] = await t.db.select().from(passwordResetTokens).where(eq(passwordResetTokens.tokenHash, sha256(token)));
      expect(row!.expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
      expect(row!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000);

      const reset = await post('/auth/password/reset', { token, password: 'a brand new password' });
      expect(reset.json()).toEqual({ ok: true });
      expect((await get('/auth/me', other.accessToken)).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: other.refreshToken })).statusCode).toBe(401);
      expect((await login('alice@example.com')).statusCode).toBe(401);
      expect((await login('alice@example.com', 'a brand new password')).statusCode).toBe(200);

      // single use
      const again = await post('/auth/password/reset', { token, password: 'yet another password' });
      expect(again.statusCode).toBe(400);
      expect(again.json().error.code).toBe('invalid_token');
    });

    it('answers ok for unknown emails without sending anything', async () => {
      t.app.services.mailer.outbox.length = 0;
      const res = await post('/auth/password/forgot', { email: 'ghost@example.com' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
      expect(t.app.services.mailer.outbox).toHaveLength(0);
    });

    it('rejects expired and superseded tokens', async () => {
      await register('alice@example.com');
      await post('/auth/password/forgot', { email: 'alice@example.com' });
      const first = decodeURIComponent(/token=([\w-]+)/.exec(t.app.services.mailer.outbox.at(-1)!.text)![1]!);
      // A request after the resend cooldown replaces the link.
      await t.db
        .update(passwordResetTokens)
        .set({ createdAt: new Date(Date.now() - PASSWORD_RESET_RESEND_COOLDOWN_MS - 1000) })
        .where(eq(passwordResetTokens.tokenHash, sha256(first)));
      await post('/auth/password/forgot', { email: 'alice@example.com' });
      const second = decodeURIComponent(/token=([\w-]+)/.exec(t.app.services.mailer.outbox.at(-1)!.text)![1]!);
      expect((await post('/auth/password/reset', { token: first, password: 'new password 123' })).statusCode).toBe(400);

      await t.db
        .update(passwordResetTokens)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(passwordResetTokens.tokenHash, sha256(second)));
      const expired = await post('/auth/password/reset', { token: second, password: 'new password 123' });
      expect(expired.statusCode).toBe(400);
      expect(expired.json().error.code).toBe('invalid_token');
      expect((await post('/auth/password/reset', { token: 'nope', password: 'short' })).statusCode).toBe(400);
    });

    it('keeps a single reset row per account however often a link is requested', async () => {
      const reg = (await register('alice@example.com')).json<AuthTokens>();
      for (let i = 0; i < 4; i++) await post('/auth/password/forgot', { email: 'alice@example.com' });
      expect(await t.db.select().from(passwordResetTokens).where(eq(passwordResetTokens.userId, reg.user.id))).toHaveLength(1);
    });

    it('sends nothing to disabled accounts', async () => {
      const { user } = await t.createUser({ email: 'gone@example.com' });
      await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, user.id));
      t.app.services.mailer.outbox.length = 0;
      expect((await post('/auth/password/forgot', { email: 'gone@example.com' })).json()).toEqual({ ok: true });
      expect(t.app.services.mailer.outbox).toHaveLength(0);
    });
  });

  describe('password change', () => {
    it('verifies the current password and revokes the other sessions only', async () => {
      const reg = (await register('alice@example.com')).json<AuthTokens>();
      const other = (await login('alice@example.com')).json<AuthTokens>();

      const wrong = await post(
        '/auth/password/change',
        { currentPassword: 'wrong password', newPassword: 'something new 1' },
        t.bearer(reg.accessToken),
      );
      expect(wrong.statusCode).toBe(403);
      expect(wrong.json().error.code).toBe('invalid_credentials');

      const res = await post(
        '/auth/password/change',
        { currentPassword: PASSWORD, newPassword: 'something new 1' },
        t.bearer(reg.accessToken),
      );
      expect(res.json()).toEqual({ ok: true });
      expect((await get('/auth/me', reg.accessToken)).statusCode).toBe(200);
      expect((await get('/auth/me', other.accessToken)).statusCode).toBe(401);
      expect((await login('alice@example.com', 'something new 1')).statusCode).toBe(200);
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.password_change'))).toHaveLength(1);

      const short = await post('/auth/password/change', { currentPassword: 'something new 1', newPassword: 'x' }, t.bearer(reg.accessToken));
      expect(short.statusCode).toBe(400);
    });
  });

  describe('account update', () => {
    const patch = (token: string, payload: unknown) =>
      t.app.inject({ method: 'PATCH', url: '/api/v1/auth/account', payload: payload as object, headers: t.bearer(token) });

    it('updates the display name without a password', async () => {
      const reg = (await register()).json<AuthTokens>();
      const res = await patch(reg.accessToken, { displayName: 'Ally' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ displayName: 'Ally', email: 'alice@example.com' });
    });

    it('requires the current password to change email and rejects taken addresses', async () => {
      const reg = (await register('alice@example.com')).json<AuthTokens>();
      await register('bob@example.com');
      expect((await patch(reg.accessToken, { email: 'new@example.com' })).statusCode).toBe(400);
      const wrong = await patch(reg.accessToken, { email: 'new@example.com', currentPassword: 'nope nope' });
      expect(wrong.statusCode).toBe(403);
      expect(wrong.json().error.code).toBe('invalid_credentials');
      const taken = await patch(reg.accessToken, { email: 'BOB@example.com', currentPassword: PASSWORD });
      expect(taken.statusCode).toBe(409);
      const ok = await patch(reg.accessToken, { email: ' New@Example.com ', currentPassword: PASSWORD });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().email).toBe('new@example.com');
      expect((await login('new@example.com')).statusCode).toBe(200);
      // Same email again is a no-op that needs no password.
      expect((await patch(reg.accessToken, { email: 'new@example.com' })).statusCode).toBe(200);
    });

    it('voids reset links sent to the old address and notifies it of the change', async () => {
      const reg = (await register('alice@example.com')).json<AuthTokens>();
      await post('/auth/password/forgot', { email: 'alice@example.com' });
      const token = decodeURIComponent(/token=([\w-]+)/.exec(t.app.services.mailer.outbox.at(-1)!.text)![1]!);

      const res = await patch(reg.accessToken, { email: 'alice.new@example.com', currentPassword: PASSWORD });
      expect(res.statusCode).toBe(200);
      const notice = t.app.services.mailer.outbox.at(-1)!;
      expect(notice.to).toBe('alice@example.com');
      expect(notice.text).toContain('alice.new@example.com');
      expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.email_change'))).toHaveLength(1);

      const reset = await post('/auth/password/reset', { token, password: 'hijacked password 1' });
      expect(reset.statusCode).toBe(400);
      expect(reset.json().error.code).toBe('invalid_token');
    });

    it('requires authentication and validates the body', async () => {
      expect((await t.app.inject({ method: 'PATCH', url: '/api/v1/auth/account', payload: { displayName: 'X' } })).statusCode).toBe(401);
      const reg = (await register()).json<AuthTokens>();
      expect((await patch(reg.accessToken, { email: 'not-an-email', currentPassword: PASSWORD })).statusCode).toBe(400);
      expect((await patch(reg.accessToken, { displayName: 'x'.repeat(61) })).statusCode).toBe(400);
      // displayName: null clears it.
      expect((await patch(reg.accessToken, { displayName: null })).json().displayName).toBeNull();
    });
  });

  it('never leaves dangling unrevoked sessions after logout of every device', async () => {
    const reg = (await register()).json<AuthTokens>();
    await post('/auth/logout', {}, t.bearer(reg.accessToken));
    const live = await t.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, reg.user.id), isNull(sessions.revokedAt)));
    expect(live).toHaveLength(0);
  });
});
