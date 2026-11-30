import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthTokens } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, profiles, sessions } from '../../db/schema';
import { hashPassword } from '../../lib/passwords';
import { PIN_DAILY_MAX_FAILURES, PIN_DAILY_WINDOW_MS, PIN_MAX_FAILURES } from './routes';

describe('POST /auth/profile (profile selection)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const select = (token: string, payload: unknown) =>
    t.app.inject({ method: 'POST', url: '/api/v1/auth/profile', payload: payload as object, headers: t.bearer(token) });

  it('selects an unlocked profile, remembers it on the session and keeps it across refresh', async () => {
    const u = await t.createUser();
    const [kids] = await t.db.insert(profiles).values({ userId: u.user.id, name: 'Kids', isKids: true, maturityLevel: 7 }).returning();
    const res = await select(u.accountToken, { profileId: kids!.id });
    expect(res.statusCode).toBe(200);
    const body = res.json<AuthTokens>();
    expect(body.profileId).toBe(kids!.id);
    expect(body.refreshToken).toBeUndefined(); // profile switch does not rotate the refresh token
    expect((await t.app.services.tokens.verifyAccess(body.accessToken)).pid).toBe(kids!.id);
    const [session] = await t.db.select().from(sessions).where(eq(sessions.id, u.sessionId));
    expect(session!.profileId).toBe(kids!.id);

    // A real refresh keeps the selected profile.
    const login = (
      await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: u.user.email, password: u.password, device: { name: 'iPad', platform: 'ipados' } },
      })
    ).json<AuthTokens>();
    await select(login.accessToken, { profileId: kids!.id });
    const refreshed = await t.app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken: login.refreshToken } });
    expect(refreshed.json<AuthTokens>().profileId).toBe(kids!.id);
  });

  it("returns 404 for another account's profile (no IDOR)", async () => {
    const alice = await t.createUser();
    const bob = await t.createUser();
    const res = await select(alice.accountToken, { profileId: bob.profileId });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('requires the PIN of a locked profile and throttles wrong guesses', async () => {
    const u = await t.createUser();
    await t.db.update(profiles).set({ pinHash: await hashPassword('4321') }).where(eq(profiles.id, u.profileId));

    const missing = await select(u.accountToken, { profileId: u.profileId });
    expect(missing.statusCode).toBe(403);
    expect(missing.json().error.code).toBe('profile_pin_required');

    for (let i = 0; i < PIN_MAX_FAILURES; i++) {
      const wrong = await select(u.accountToken, { profileId: u.profileId, pin: i === 0 ? 'abcd' : '0000' });
      expect(wrong.statusCode).toBe(403);
      expect(wrong.json().error.code).toBe('invalid_pin');
    }
    // Even the right PIN is refused while throttled.
    const blocked = await select(u.accountToken, { profileId: u.profileId, pin: '4321' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('rate_limited');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('cannot be bypassed by firing many guesses in parallel', async () => {
    const u = await t.createUser();
    await t.db.update(profiles).set({ pinHash: await hashPassword('7391') }).where(eq(profiles.id, u.profileId));
    // 30 different wrong PINs at once (plus the right one last): only PIN_MAX_FAILURES may reach argon2.
    const guesses = Array.from({ length: 30 }, (_, i) => String(1000 + i));
    const results = await Promise.all(guesses.map((pin) => select(u.accountToken, { profileId: u.profileId, pin })));
    const codes = results.map((r) => r.json().error.code as string);
    expect(codes.filter((c) => c === 'invalid_pin')).toHaveLength(PIN_MAX_FAILURES);
    expect(codes.filter((c) => c === 'rate_limited')).toHaveLength(30 - PIN_MAX_FAILURES);
    expect((await select(u.accountToken, { profileId: u.profileId, pin: '7391' })).statusCode).toBe(429);
  });

  it('accepts the right PIN and resets the failure counter', async () => {
    const u = await t.createUser();
    await t.db.update(profiles).set({ pinHash: await hashPassword('2468') }).where(eq(profiles.id, u.profileId));
    for (let i = 0; i < PIN_MAX_FAILURES - 1; i++) await select(u.accountToken, { profileId: u.profileId, pin: '1111' });
    const ok = await select(u.accountToken, { profileId: u.profileId, pin: '2468' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<AuthTokens>().profileId).toBe(u.profileId);
    // Counter was reset: another wrong guess is a plain invalid_pin, not 429.
    expect((await select(u.accountToken, { profileId: u.profileId, pin: '1111' })).json().error.code).toBe('invalid_pin');
  });

  describe('daily cap on wrong PINs (auth-5)', () => {
    /** Wrong PINs logged over the last day, spread so the 15-minute window alone would allow more. */
    const pastFailures = (userId: string, profileId: string, count: number, from = Date.now() - PIN_DAILY_WINDOW_MS + 60_000) =>
      t.db.insert(auditLog).values(
        Array.from({ length: count }, (_, i) => ({
          actorUserId: userId,
          action: 'profile.pin_failed',
          targetType: 'profile',
          targetId: profileId,
          createdAt: new Date(from + i * 60_000),
        })),
      );

    it('refuses wrong and right PINs once the day\'s budget is spent, also after a restart', async () => {
      const u = await t.createUser();
      await t.db.update(profiles).set({ pinHash: await hashPassword('2468') }).where(eq(profiles.id, u.profileId));
      await pastFailures(u.user.id, u.profileId, PIN_DAILY_MAX_FAILURES);

      const wrong = await select(u.accountToken, { profileId: u.profileId, pin: '1111' });
      expect(wrong.statusCode).toBe(429);
      expect(Number(wrong.headers['retry-after'])).toBeGreaterThan(0);
      expect((await select(u.accountToken, { profileId: u.profileId, pin: '2468' })).statusCode).toBe(429);

      // A fresh app instance (= server restart, in-memory counters gone) still refuses.
      const restarted = await createTestContext();
      try {
        const res = await restarted.app.inject({
          method: 'POST',
          url: '/api/v1/auth/profile',
          payload: { profileId: u.profileId, pin: '2468' },
          headers: t.bearer(u.accountToken),
        });
        expect(res.statusCode).toBe(429);
      } finally {
        await restarted.close();
      }
    });

    it('lets older failures age out, and a PIN reset by the account holder starts afresh', async () => {
      const u = await t.createUser();
      await t.db.update(profiles).set({ pinHash: await hashPassword('2468') }).where(eq(profiles.id, u.profileId));
      // Older than 24 h: they no longer count.
      await pastFailures(u.user.id, u.profileId, PIN_DAILY_MAX_FAILURES, Date.now() - 2 * PIN_DAILY_WINDOW_MS);
      expect((await select(u.accountToken, { profileId: u.profileId, pin: '2468' })).statusCode).toBe(200);

      await pastFailures(u.user.id, u.profileId, PIN_DAILY_MAX_FAILURES);
      expect((await select(u.accountToken, { profileId: u.profileId, pin: '2468' })).statusCode).toBe(429);
      const reset = await t.app.inject({
        method: 'PUT',
        url: `/api/v1/profiles/${u.profileId}/pin`,
        payload: { pin: '1357', password: u.password },
        headers: t.bearer(u.accountToken),
      });
      expect(reset.statusCode).toBe(200);
      expect((await select(u.accountToken, { profileId: u.profileId, pin: '1357' })).statusCode).toBe(200);
    });
  });

  it('requires authentication and a valid body', async () => {
    const u = await t.createUser();
    expect((await t.app.inject({ method: 'POST', url: '/api/v1/auth/profile', payload: { profileId: u.profileId } })).statusCode).toBe(401);
    expect((await select(u.accountToken, { profileId: 'nope' })).statusCode).toBe(400);
  });
});
