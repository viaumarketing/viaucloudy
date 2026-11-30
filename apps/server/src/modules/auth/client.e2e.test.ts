import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../app';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { deviceCodes } from '../../db/schema';
import { settlePasswordResetWork } from './password';
// The typed client ships TypeScript source; import just the pieces this module owns (no workspace dep needed).
import { AuthApi } from '../../../../../packages/api-client/src/auth';
import { DevicesApi } from '../../../../../packages/api-client/src/devices';
import { ApiError, HttpClient, type ApiClientOptions } from '../../../../../packages/api-client/src/http';
import { ProfilesApi } from '../../../../../packages/api-client/src/profiles';
import { SystemApi } from '../../../../../packages/api-client/src/system';

/**
 * Drives the real @viaucloudy/api-client domain classes against the Fastify app (via inject), proving that
 * every client method hits a route that exists with the shape the server expects.
 */

/** A `fetch` that routes into `app.inject`, with a tiny cookie jar (for web cookie-refresh mode). */
function injectFetch(app: App): typeof fetch {
  const jar = new Map<string, string>();
  return async (input, init) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers,
      payload: init?.body as string | undefined,
    });
    for (const c of res.cookies) {
      if (c.value === '' || (c.maxAge !== undefined && c.maxAge <= 0)) jar.delete(c.name);
      else jar.set(c.name, c.value);
    }
    const out = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (k !== 'set-cookie' && v !== undefined) out.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }
    const noBody = res.statusCode === 204 || res.statusCode === 304;
    return new Response(noBody ? null : res.rawPayload, { status: res.statusCode, headers: out });
  };
}

function makeClient(app: App, identity: ApiClientOptions['identity'], opts: Partial<ApiClientOptions> = {}) {
  const http = new HttpClient({ baseUrl: 'http://nas.local', identity, fetch: injectFetch(app), ...opts });
  return { http, system: new SystemApi(http), auth: new AuthApi(http), profiles: new ProfilesApi(http), devices: new DevicesApi(http) };
}

describe('api-client ↔ server (system, auth, profiles, devices)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('native app: setup, register, profiles, PIN-locked profile switch, devices, logout', async () => {
    const api = makeClient(t.app, { platform: 'ios', deviceName: 'iPhone 17', appVersion: '1.0.0' });
    expect((await api.system.health()).status).toBe('ok');
    expect((await api.system.info()).setupRequired).toBe(true);

    const tokens = await api.auth.register({ email: 'Owner@Example.com', password: 'correct horse battery', displayName: 'Dana' });
    expect(tokens.user.role).toBe('owner');
    expect(await api.http.tokens.get()).toEqual({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });

    const me = await api.auth.me();
    expect(me.user.email).toBe('owner@example.com');
    expect(me.profile?.name).toBe('Dana');
    expect(me.entitlements.isStaff).toBe(true);

    const kids = await api.profiles.create({ name: 'Kids', isKids: true });
    expect(kids.maturityLevel).toBe(7);
    const renamed = await api.profiles.update(kids.id, { name: 'Little ones', autoplayPreviews: false });
    expect(renamed).toMatchObject({ name: 'Little ones', autoplayPreviews: false });
    expect((await api.profiles.list()).map((p) => p.name)).toEqual(['Dana', 'Little ones']);

    const { avatars } = await api.profiles.avatars();
    expect(avatars.length).toBeGreaterThanOrEqual(24);
    const svg = await fetchVia(t.app, api.profiles.avatarUrl(renamed.avatarUrl));
    expect(svg).toContain('<svg');
    expect(api.profiles.avatarUrl('avatar-02')).toBe('http://nas.local/api/v1/profiles/avatars/avatar-02.svg');

    await api.profiles.setPin(me.profile!.id, { pin: '9876', password: 'correct horse battery' });
    await api.auth.selectProfile({ profileId: kids.id });
    const locked = await api.auth.selectProfile({ profileId: me.profile!.id }).catch((e: unknown) => e);
    expect(locked).toBeInstanceOf(ApiError);
    expect((locked as ApiError).code).toBe('profile_pin_required');
    const switched = await api.auth.selectProfile({ profileId: me.profile!.id, pin: '9876' });
    expect(switched.profileId).toBe(me.profile!.id);
    // Profile selection keeps the stored refresh token.
    expect((await api.http.tokens.get()).refreshToken).toBe(tokens.refreshToken);
    await api.profiles.setPin(me.profile!.id, { pin: null, password: 'correct horse battery' });
    await api.profiles.remove(kids.id);

    const devices = await api.devices.list();
    expect(devices).toEqual([expect.objectContaining({ name: 'iPhone 17', platform: 'ios', appVersion: '1.0.0', current: true })]);

    const account = await api.auth.updateAccount({ displayName: 'Dana S.' });
    expect(account.displayName).toBe('Dana S.');
    await api.auth.changePassword({ currentPassword: 'correct horse battery', newPassword: 'even better horse battery' });

    expect(await api.auth.logout()).toEqual({ ok: true });
    expect(await api.http.tokens.get()).toEqual({ accessToken: null, refreshToken: null });
  });

  it('refreshes transparently (rotating the stored refresh token) when the access token is rejected', async () => {
    const api = makeClient(t.app, { platform: 'android', deviceName: 'Pixel' });
    const first = await api.auth.register({ email: 'a@example.com', password: 'correct horse battery' });
    // The account's token with a broken signature: rejected (401), and sent again once refreshed (same account).
    const rejected = withBrokenSignature(first.accessToken);
    await api.http.tokens.set({ accessToken: rejected, refreshToken: first.refreshToken! });
    const me = await api.auth.me();
    expect(me.user.email).toBe('a@example.com');
    const stored = await api.http.tokens.get();
    expect(stored.refreshToken).not.toBe(first.refreshToken);
    expect(stored.accessToken).not.toBe(rejected);

    const explicit = await api.auth.refresh();
    expect(explicit.refreshToken).not.toBe(stored.refreshToken);

    // A token whose account cannot be read is refreshed too, but the request is not sent again (fails closed).
    await api.http.tokens.set({ accessToken: 'garbage', refreshToken: explicit.refreshToken! });
    await expect(api.auth.me()).rejects.toMatchObject({ status: 401 });
    expect((await api.auth.me()).user.email).toBe('a@example.com');
  });

  it('web app: refresh token lives in the httpOnly cookie, never in the token store', async () => {
    const web = makeClient(t.app, { platform: 'web', deviceName: 'Chrome on macOS' }, { cookieRefresh: true });
    const registered = await web.auth.register({ email: 'w@example.com', password: 'correct horse battery' });
    expect((await web.http.tokens.get()).refreshToken).toBeNull();
    await web.http.tokens.set({ accessToken: withBrokenSignature(registered.accessToken), refreshToken: null });
    // 401 → cookie refresh → retry
    expect((await web.auth.me()).user.email).toBe('w@example.com');
    await web.auth.logout();
    // Cookie was cleared by logout, so a refresh now fails.
    await expect(web.auth.refresh()).rejects.toMatchObject({ status: 401 });
  });

  it('TV sign-in by code, approved from a phone', async () => {
    const phone = makeClient(t.app, { platform: 'android', deviceName: 'Phone' });
    await phone.auth.register({ email: 'tv-owner@example.com', password: 'correct horse battery' });
    const tv = makeClient(t.app, { platform: 'android_tv', deviceName: 'Shield', appVersion: '3.1.0' });

    const code = await tv.auth.requestDeviceCode();
    await expect(tv.auth.pollDeviceCode(code.deviceCode)).rejects.toMatchObject({ code: 'authorization_pending' });

    const info = await phone.auth.getDeviceCode(code.userCode.toLowerCase());
    expect(info).toMatchObject({ deviceName: 'Shield', platform: 'android_tv' });
    await phone.auth.approveDeviceCode({ userCode: code.userCode, approve: true });

    // interval 0 for the test: the poll right after approval succeeds (the 5 s pacing is covered server-side).
    await t.db.update(deviceCodes).set({ lastPolledAt: new Date(Date.now() - 60_000) });
    const tokens = await tv.auth.waitForDeviceApproval({ ...code, interval: 0 });
    expect(tokens.refreshToken).toBeDefined();
    expect((await tv.auth.me()).user.email).toBe('tv-owner@example.com');

    // The phone sees the TV and can sign it out remotely.
    const tvDevice = (await phone.devices.list()).find((d) => d.name === 'Shield')!;
    expect(tvDevice).toMatchObject({ platform: 'android_tv', appVersion: '3.1.0', current: false });
    await phone.devices.revoke(tvDevice.id);
    await expect(tv.auth.me()).rejects.toMatchObject({ status: 401 });
  });

  it('TV sign-in denied from the phone rejects the waiting TV', async () => {
    const phone = makeClient(t.app, { platform: 'ios', deviceName: 'Phone' });
    await phone.auth.register({ email: 'deny@example.com', password: 'correct horse battery' });
    const tv = makeClient(t.app, { platform: 'webos', deviceName: 'LG' });
    const code = await tv.auth.requestDeviceCode();
    await phone.auth.approveDeviceCode({ userCode: code.userCode, approve: false });
    await expect(tv.auth.waitForDeviceApproval({ ...code, interval: 0 })).rejects.toMatchObject({ code: 'forbidden' });

    const controller = new AbortController();
    controller.abort(new Error('user cancelled'));
    await expect(tv.auth.waitForDeviceApproval(code, { signal: controller.signal })).rejects.toThrow('user cancelled');
  });

  it('password reset and sign-out-all', async () => {
    const a = makeClient(t.app, { platform: 'web', deviceName: 'Laptop' });
    await a.auth.register({ email: 'reset@example.com', password: 'correct horse battery' });
    const b = makeClient(t.app, { platform: 'ipados', deviceName: 'iPad' });
    await b.auth.login({ email: 'reset@example.com', password: 'correct horse battery' });

    await a.devices.signOutAll();
    await expect(b.auth.me()).rejects.toMatchObject({ status: 401 });
    expect((await a.devices.list()).map((d) => d.name)).toEqual(['Laptop']);

    const anon = makeClient(t.app, { platform: 'web', deviceName: 'Browser' });
    expect(await anon.auth.forgotPassword({ email: 'reset@example.com' })).toEqual({ ok: true });
    await settlePasswordResetWork(t.app); // the link is mailed after the response
    const token = decodeURIComponent(/token=([\w-]+)/.exec(t.app.services.mailer.outbox.at(-1)!.text)![1]!);
    await anon.auth.resetPassword({ token, password: 'a whole new password' });
    await expect(a.auth.me()).rejects.toMatchObject({ status: 401 });
    const relogin = await anon.auth.login({ email: 'reset@example.com', password: 'a whole new password' });
    expect(relogin.user.email).toBe('reset@example.com');
  });
});

/** An access token the server rejects (401) that still names its account: the client may send a request again. */
const withBrokenSignature = (token: string) => token.replace(/\.[^.]+$/, '.not-the-signature');

async function fetchVia(app: App, url: string): Promise<string> {
  const res = await app.inject({ method: 'GET', url: new URL(url).pathname });
  return res.body;
}
