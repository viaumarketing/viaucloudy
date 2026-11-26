import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthTokens, DeviceCodeResponse } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, deviceCodes, devices, sessions } from '../../db/schema';
import { sha256 } from '../../lib/crypto';

const tv = { name: 'Living room TV', platform: 'tizen', appVersion: '2.0.1' } as const;

describe('device authorization (TV sign-in by code)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
    t.app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object, headers });

  async function start(): Promise<DeviceCodeResponse> {
    const res = await post('/auth/device-code', { device: tv });
    expect(res.statusCode).toBe(200);
    return res.json<DeviceCodeResponse>();
  }

  /** Pretend the TV waited a full interval since its last poll. */
  const waitInterval = (deviceCode: string) =>
    t.db
      .update(deviceCodes)
      .set({ lastPolledAt: new Date(Date.now() - 10_000) })
      .where(eq(deviceCodes.deviceCodeHash, sha256(deviceCode)));

  it('issues a human code with verification URLs', async () => {
    const code = await start();
    expect(code.userCode).toMatch(/^[BCDFGHJKMNPQRSTVWXZ2-9]{4}-[BCDFGHJKMNPQRSTVWXZ2-9]{4}$/);
    expect(code).toMatchObject({
      verificationUrl: 'http://localhost:8080/activate',
      verificationUrlComplete: `http://localhost:8080/activate?code=${code.userCode}`,
      expiresIn: 900,
      interval: 5,
    });
    const [row] = await t.db.select().from(deviceCodes);
    // Only the hash of the secret device code is stored.
    expect(row!.deviceCodeHash).toBe(sha256(code.deviceCode));
    expect(row!.deviceCodeHash).not.toContain(code.deviceCode);
    expect(row!.expiresAt.getTime() - Date.now()).toBeGreaterThan(890_000);
  });

  it('runs pending → slow_down → approved → tokens → consumed', async () => {
    const { user, accountToken } = await t.createUser();
    const code = await start();

    const pending = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(pending.statusCode).toBe(400);
    expect(pending.json().error.code).toBe('authorization_pending');

    const tooFast = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(tooFast.statusCode).toBe(400);
    expect(tooFast.json().error.code).toBe('slow_down');

    // The signed-in user looks the code up (typed sloppily) and approves it.
    const info = await t.app.inject({
      method: 'GET',
      url: `/api/v1/auth/device-code/${code.userCode.toLowerCase().replace('-', '')}`,
      headers: t.bearer(accountToken),
    });
    expect(info.statusCode).toBe(200);
    expect(info.json()).toMatchObject({ userCode: code.userCode, deviceName: 'Living room TV', platform: 'tizen' });

    const approve = await post('/auth/device-code/approve', { userCode: code.userCode, approve: true }, t.bearer(accountToken));
    expect(approve.json()).toEqual({ ok: true });
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'device_code.approve'))).toHaveLength(1);

    await waitInterval(code.deviceCode);
    const done = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(done.statusCode).toBe(200);
    const tokens = done.json<AuthTokens>();
    expect(tokens.user.id).toBe(user.id);
    expect(tokens.profileId).toBeNull();
    expect(tokens.refreshToken).toEqual(expect.any(String));

    // A TV device + 90-day session were created for the approving user.
    const [session] = await t.db.select().from(sessions).where(eq(sessions.refreshTokenHash, sha256(tokens.refreshToken!)));
    expect(session!.userId).toBe(user.id);
    expect(session!.expiresAt.getTime() - Date.now()).toBeGreaterThan(89 * 86_400_000);
    const [device] = await t.db.select().from(devices).where(eq(devices.id, session!.deviceId));
    expect(device).toMatchObject({ name: 'Living room TV', platform: 'tizen', appVersion: '2.0.1' });

    const me = await t.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: t.bearer(tokens.accessToken) });
    expect(me.statusCode).toBe(200);

    // Tokens are handed out exactly once.
    await waitInterval(code.deviceCode);
    const again = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe('expired_token');

    // A consumed code can no longer be looked up or approved.
    const lookup = await t.app.inject({
      method: 'GET',
      url: `/api/v1/auth/device-code/${code.userCode}`,
      headers: t.bearer(accountToken),
    });
    expect(lookup.statusCode).toBe(404);
  });

  it('hands out tokens once even when polls race', async () => {
    const { accountToken } = await t.createUser();
    const code = await start();
    await post('/auth/device-code/approve', { userCode: code.userCode, approve: true }, t.bearer(accountToken));
    const results = await Promise.all([1, 2, 3].map(() => post('/auth/device-code/poll', { deviceCode: code.deviceCode })));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });

  it('reports a denied request as forbidden', async () => {
    const { accountToken } = await t.createUser();
    const code = await start();
    const deny = await post('/auth/device-code/approve', { userCode: code.userCode, approve: false }, t.bearer(accountToken));
    expect(deny.statusCode).toBe(200);
    const res = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('forbidden');
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'device_code.deny'))).toHaveLength(1);
  });

  it('expires codes after 15 minutes and rejects unknown device codes', async () => {
    const { accountToken } = await t.createUser();
    const code = await start();
    await t.db
      .update(deviceCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceCodes.deviceCodeHash, sha256(code.deviceCode)));
    const res = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(res.json().error.code).toBe('expired_token');
    expect((await post('/auth/device-code/poll', { deviceCode: 'made-up' })).json().error.code).toBe('expired_token');
    const approve = await post('/auth/device-code/approve', { userCode: code.userCode, approve: true }, t.bearer(accountToken));
    expect(approve.statusCode).toBe(404);
  });

  it('requires an account to look up or approve, and does not let a second account hijack an approval', async () => {
    const code = await start();
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/auth/device-code/${code.userCode}` })).statusCode).toBe(401);
    expect((await post('/auth/device-code/approve', { userCode: code.userCode, approve: true })).statusCode).toBe(401);

    const alice = await t.createUser();
    const mallory = await t.createUser();
    await post('/auth/device-code/approve', { userCode: code.userCode, approve: true }, t.bearer(alice.accountToken));
    // Mallory can neither see, re-approve nor deny Alice's approved code.
    expect(
      (await t.app.inject({ method: 'GET', url: `/api/v1/auth/device-code/${code.userCode}`, headers: t.bearer(mallory.accountToken) }))
        .statusCode,
    ).toBe(404);
    expect((await post('/auth/device-code/approve', { userCode: code.userCode, approve: false }, t.bearer(mallory.accountToken))).statusCode).toBe(404);

    const res = await post('/auth/device-code/poll', { deviceCode: code.deviceCode });
    expect(res.json<AuthTokens>().user.id).toBe(alice.user.id);
  });

  it('validates input', async () => {
    expect((await post('/auth/device-code', { device: { name: '', platform: 'tizen' } })).statusCode).toBe(400);
    expect((await post('/auth/device-code/poll', {})).statusCode).toBe(400);
  });
});
