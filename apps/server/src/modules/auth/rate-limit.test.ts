import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { FailureThrottle } from './throttle';

describe('auth rate limits', () => {
  // Under NODE_ENV=test the limits are relaxed; this context opts into production-like strict ones.
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext({ config: { authRateLimits: { login: 3, register: 2, passwordForgot: 2, deviceCode: 2 } } });
    await t.reset();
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
