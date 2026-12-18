import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, passwordResetTokens } from '../../db/schema';
import { PASSWORD_RESET_RESEND_COOLDOWN_MS, settlePasswordResetWork } from './password';
import {
  clientAddressKey,
  EMAIL_CONFLICT_MAX,
  FailureThrottle,
  PASSWORD_MAX_FAILURES,
  PASSWORD_WINDOW_MS,
  RESET_MAIL_MAX,
} from './throttle';

describe('auth rate limits', () => {
  // Under NODE_ENV=test the limits are relaxed; this context opts into production-like strict ones.
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext({ config: { authRateLimits: { login: 3, register: 2, passwordForgot: 2, deviceCode: 2 } } });
    await t.reset();
    await t.app.services.settings.set('registration.open', true); // closed by default
  });
  afterAll(() => t.close());

  const post = (url: string, payload: object, remoteAddress: string) =>
    t.app.inject({ method: 'POST', url: `/api/v1${url}`, payload, remoteAddress });

  it('limits login attempts per IP', async () => {
    const body = { email: 'x@example.com', password: 'whatever pw', device: { name: 'Web', platform: 'web' } };
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await post('/auth/login', body, '203.0.113.7')).statusCode);
    expect(codes).toEqual([401, 401, 401, 429]);
    const limited = await post('/auth/login', body, '203.0.113.7');
    expect(limited.json().error.code).toBe('rate_limited');
    // Another IP is unaffected.
    expect((await post('/auth/login', body, '203.0.113.8')).statusCode).toBe(401);
  });

  it('limits forgot-password, registration and device-code requests', async () => {
    const ip = '198.51.100.1';
    const forgot = [];
    for (let i = 0; i < 3; i++) forgot.push((await post('/auth/password/forgot', { email: 'a@example.com' }, ip)).statusCode);
    expect(forgot).toEqual([200, 200, 429]);

    const reg = [];
    for (let i = 0; i < 3; i++) {
      reg.push(
        (
          await post(
            '/auth/register',
            { email: `r${i}@example.com`, password: 'long enough pw', device: { name: 'Web', platform: 'web' } },
            ip,
          )
        ).statusCode,
      );
    }
    expect(reg).toEqual([200, 200, 429]);

    const dc = [];
    for (let i = 0; i < 3; i++) dc.push((await post('/auth/device-code', { device: { name: 'TV', platform: 'webos' } }, ip)).statusCode);
    expect(dc).toEqual([200, 200, 429]);
  });
});

describe('FailureThrottle', () => {
  it('blocks after N failures inside the window and unblocks as failures age out', () => {
    const th = new FailureThrottle(3, 60_000);
    const t0 = 1_000_000;
    th.fail('k', t0);
    th.fail('k', t0 + 10_000);
    expect(th.retryAfterSeconds('k', t0 + 10_000)).toBe(0);
    th.fail('k', t0 + 20_000);
    expect(th.retryAfterSeconds('k', t0 + 20_000)).toBe(40);
    expect(th.retryAfterSeconds('other', t0 + 20_000)).toBe(0);
    // first failure leaves the window at t0+60s
    expect(th.retryAfterSeconds('k', t0 + 60_001)).toBe(0);
    th.fail('k', t0 + 61_000);
    expect(th.retryAfterSeconds('k', t0 + 61_000)).toBeGreaterThan(0);
    th.reset('k');
    expect(th.retryAfterSeconds('k', t0 + 61_000)).toBe(0);
  });
});

describe('FailureThrottle.begin', () => {
  it('counts the attempt up front so concurrent attempts cannot exceed the limit', () => {
    const th = new FailureThrottle(2, 60_000);
    const t0 = 5_000_000;
    expect(th.begin('k', t0)).toBe(0);
    expect(th.begin('k', t0)).toBe(0);
    // Two attempts are "in flight": the third is refused before either finished verifying.
    expect(th.begin('k', t0)).toBe(60);
    // A successful attempt clears the key.
    th.reset('k');
    expect(th.begin('k', t0)).toBe(0);
  });
});

describe('per-account and per-recipient limits (security regressions)', () => {
  // Default test config: the per-IP limits are effectively off, so only the new limits are exercised.
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    await t.app.services.settings.set('registration.open', true); // closed by default
  });

  const inject = (method: 'POST' | 'PATCH', url: string, payload: object, remoteAddress: string, token?: string) =>
    t.app.inject({ method, url: `/api/v1${url}`, payload, remoteAddress, headers: token ? t.bearer(token) : {} });
  const device = { name: 'Web', platform: 'web' } as const;

  describe('sign-in (platform-1)', () => {
    it('limits wrong passwords per account, whatever the client address', async () => {
      const u = await t.createUser({ email: 'target@example.com' });
      const codes: number[] = [];
      for (let i = 0; i < PASSWORD_MAX_FAILURES; i++) {
        codes.push((await inject('POST', '/auth/login', { email: u.user.email, password: `wrong-${i}`, device }, `2001:db8:${i}::1`)).statusCode);
      }
      expect(codes).toEqual(Array(PASSWORD_MAX_FAILURES).fill(401));
      // Even the right password from yet another address is refused now.
      const blocked = await inject('POST', '/auth/login', { email: ' TARGET@example.com ', password: u.password, device }, '2001:db8:ff::1');
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('rate_limited');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // Another account is unaffected.
      const other = await t.createUser();
      expect((await inject('POST', '/auth/login', { email: other.user.email, password: other.password, device }, '2001:db8:0::1')).statusCode).toBe(200);
    });

    it('answers unknown addresses exactly like known ones (401 … then 429)', async () => {
      const codes: number[] = [];
      for (let i = 0; i <= PASSWORD_MAX_FAILURES; i++) {
        codes.push((await inject('POST', '/auth/login', { email: 'ghost@example.com', password: 'whatever', device }, `198.51.100.${i}`)).statusCode);
      }
      expect(codes).toEqual([...Array(PASSWORD_MAX_FAILURES).fill(401), 429]);
    });

    it('frees up once the window has passed, and a correct password resets the count', async () => {
      const u = await t.createUser();
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        for (let i = 0; i < PASSWORD_MAX_FAILURES - 1; i++) {
          expect((await inject('POST', '/auth/login', { email: u.user.email, password: 'nope', device }, '203.0.113.1')).statusCode).toBe(401);
        }
        expect((await inject('POST', '/auth/login', { email: u.user.email, password: u.password, device }, '203.0.113.1')).statusCode).toBe(200);
        // Counter cleared: a full new series of mistakes is allowed again.
        for (let i = 0; i < PASSWORD_MAX_FAILURES; i++) {
          expect((await inject('POST', '/auth/login', { email: u.user.email, password: 'nope', device }, '203.0.113.1')).statusCode).toBe(401);
        }
        expect((await inject('POST', '/auth/login', { email: u.user.email, password: u.password, device }, '203.0.113.1')).statusCode).toBe(429);
        clock.mockReturnValue(start + PASSWORD_WINDOW_MS + 1000);
        expect((await inject('POST', '/auth/login', { email: u.user.email, password: u.password, device }, '203.0.113.1')).statusCode).toBe(200);
      } finally {
        clock.mockRestore();
      }
    });

    it('limits wrong current passwords of a signed-in session (password change, email change, PIN locks)', async () => {
      const u = await t.createUser();
      for (let i = 0; i < PASSWORD_MAX_FAILURES; i++) {
        const path = ['/auth/password/change', '/auth/account', `/profiles/${u.profileId}/pin`][i % 3]!;
        const res =
          path === '/auth/password/change'
            ? await inject('POST', path, { currentPassword: `bad-${i}`, newPassword: 'a brand new pw' }, `2001:db8:${i}::5`, u.token)
            : path === '/auth/account'
              ? await inject('PATCH', path, { email: 'elsewhere@example.com', currentPassword: `bad-${i}` }, `2001:db8:${i}::5`, u.token)
              : await t.app.inject({ method: 'PUT', url: `/api/v1${path}`, payload: { pin: '1234', password: `bad-${i}` }, headers: t.bearer(u.token) });
        expect(res.statusCode, path).toBe(403);
      }
      const blocked = await inject('POST', '/auth/password/change', { currentPassword: u.password, newPassword: 'a brand new pw' }, '2001:db8:99::5', u.token);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('rate_limited');
    });

    it('keeps the tracked keys bounded under a spray of made-up addresses', () => {
      const th = new FailureThrottle(3, 60_000, 100);
      for (let i = 0; i < 1_000; i++) th.fail(`spray-${i}@example.com`, 1_000);
      expect(th.size).toBeLessThanOrEqual(100);
    });
  });

  describe('"already registered" oracle (auth-3)', () => {
    it('allows a few 409s per client address, then answers 429 to every sign-up from it', async () => {
      const taken = await t.createUser({ email: 'taken@example.com' });
      const register = (email: string, ip: string) =>
        inject('POST', '/auth/register', { email, password: 'long enough pw', device }, ip);
      const codes: number[] = [];
      for (let i = 0; i <= EMAIL_CONFLICT_MAX; i++) codes.push((await register(taken.user.email, '2001:db8:aa:bb::1')).statusCode);
      expect(codes).toEqual([...Array(EMAIL_CONFLICT_MAX).fill(409), 429]);
      // The whole /64 is blocked, also for addresses that are free (else 200 vs 429 would be the oracle).
      expect((await register('fresh-1@example.com', '2001:db8:aa:bb::99')).statusCode).toBe(429);
      // Another client is not.
      expect((await register('fresh-2@example.com', '2001:db8:aa:cc::1')).statusCode).toBe(200);
    });

    it('allows a few 409s per account on email change', async () => {
      const u = await t.createUser();
      const taken = await t.createUser();
      for (let i = 0; i < EMAIL_CONFLICT_MAX; i++) {
        const res = await inject('PATCH', '/auth/account', { email: taken.user.email, currentPassword: u.password }, `198.51.100.${i}`, u.token);
        expect(res.statusCode).toBe(409);
      }
      const blocked = await inject('PATCH', '/auth/account', { email: taken.user.email, currentPassword: u.password }, '198.51.100.200', u.token);
      expect(blocked.statusCode).toBe(429);
      const free = await inject('PATCH', '/auth/account', { email: 'free-address@example.com', currentPassword: u.password }, '198.51.100.201', u.token);
      expect(free.statusCode).toBe(429);
    });

    it('groups client addresses like the per-IP limiter', () => {
      expect(clientAddressKey('2001:db8:aa:bb::1')).toBe(clientAddressKey('2001:0db8:00aa:00bb:ffff:1:2:3'));
      expect(clientAddressKey('2001:db8:aa:bb::1')).not.toBe(clientAddressKey('2001:db8:aa:bc::1'));
      expect(clientAddressKey('::ffff:192.0.2.7')).toBe('192.0.2.7');
      expect(clientAddressKey('192.0.2.7')).toBe('192.0.2.7');
      expect(clientAddressKey('::1')).toBe('0:0:0:0::/64');
    });
  });

  describe('password-reset mails (platform-2, platform-extra-1)', () => {
    const forgot = (email: string, ip: string) => inject('POST', '/auth/password/forgot', { email }, ip);
    const tokenOf = (text: string) => decodeURIComponent(/token=([\w-]+)/.exec(text)![1]!);

    it('sends one mail per cooldown and keeps the link already sent working', async () => {
      const u = await t.createUser({ email: 'victim@example.com' });
      t.app.services.mailer.outbox.length = 0;
      for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) {
        expect((await forgot(u.user.email, ip)).json()).toEqual({ ok: true });
        await settlePasswordResetWork(t.app);
      }
      const mails = t.app.services.mailer.outbox.filter((m) => m.to === u.user.email);
      expect(mails).toHaveLength(1);
      const reset = await inject('POST', '/auth/password/reset', { token: tokenOf(mails[0]!.text), password: 'my new password 1' }, '203.0.113.4');
      expect(reset.statusCode).toBe(200);
    });

    it('sends a new link after the cooldown, and at most a few per hour', async () => {
      const u = await t.createUser();
      t.app.services.mailer.outbox.length = 0;
      const age = () =>
        t.db
          .update(passwordResetTokens)
          .set({ createdAt: new Date(Date.now() - PASSWORD_RESET_RESEND_COOLDOWN_MS - 1000) })
          .where(eq(passwordResetTokens.userId, u.user.id));
      for (let i = 0; i < RESET_MAIL_MAX + 2; i++) {
        await forgot(u.user.email, `198.51.100.${i}`);
        await settlePasswordResetWork(t.app);
        await age();
      }
      expect(t.app.services.mailer.outbox.filter((m) => m.to === u.user.email)).toHaveLength(RESET_MAIL_MAX);
    });

    it('answers before the account-specific work is done (no timing oracle)', async () => {
      const u = await t.createUser();
      t.app.services.mailer.outbox.length = 0;
      const realRecord = t.app.services.audit.record.bind(t.app.services.audit);
      const slow = vi
        .spyOn(t.app.services.audit, 'record')
        .mockImplementation(async (entry) => {
          await new Promise((r) => setTimeout(r, 500));
          return realRecord(entry);
        });
      try {
        const started = performance.now();
        const res = await forgot(u.user.email, '192.0.2.1');
        const elapsed = performance.now() - started;
        expect(res.json()).toEqual({ ok: true });
        expect(elapsed).toBeLessThan(250);
        // The work still completes: link stored, mail sent, audit row written.
        await settlePasswordResetWork(t.app);
        expect(t.app.services.mailer.outbox.filter((m) => m.to === u.user.email)).toHaveLength(1);
        expect(await t.db.select().from(passwordResetTokens).where(eq(passwordResetTokens.userId, u.user.id))).toHaveLength(1);
        expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.password_reset_requested'))).toHaveLength(1);
      } finally {
        slow.mockRestore();
      }
    });
  });
});
