import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthTokens, Device } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, devices, libraries, mediaFiles, playbackSessions, sessions, titles } from '../../db/schema';

describe('devices module', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const req = (method: 'GET' | 'POST' | 'DELETE', url: string, token?: string, payload?: unknown, remoteAddress?: string) =>
    t.app.inject({ method, url: `/api/v1${url}`, payload: payload as object, headers: token ? t.bearer(token) : {}, remoteAddress });

  async function signIn(email: string, password: string, device: { name: string; platform: string }, ip = '127.0.0.1') {
    const res = await req('POST', '/auth/login', undefined, { email, password, device }, ip);
    expect(res.statusCode).toBe(200);
    return res.json<AuthTokens>();
  }

  it('lists live devices with the current one flagged first', async () => {
    const u = await t.createUser();
    const tv = await signIn(u.user.email, u.password, { name: 'Bedroom TV', platform: 'webos' }, '192.168.1.40');
    const phone = await signIn(u.user.email, u.password, { name: 'iPhone', platform: 'ios' }, '192.168.1.41');
    // An expired session's device is not "signed in" any more.
    const stale = await signIn(u.user.email, u.password, { name: 'Old laptop', platform: 'web' });
    const staleClaims = await t.app.services.tokens.verifyAccess(stale.accessToken);
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, staleClaims.sid));

    const res = await req('GET', '/devices', phone.accessToken);
    expect(res.statusCode).toBe(200);
    const list = res.json<Device[]>();
    expect(list.map((d) => d.name).sort()).toEqual(['Bedroom TV', 'Test device', 'iPhone']);
    expect(list[0]).toMatchObject({ name: 'iPhone', platform: 'ios', current: true, lastIp: '192.168.1.41' });
    expect(list.filter((d) => d.current)).toHaveLength(1);
    const tvRow = list.find((d) => d.name === 'Bedroom TV')!;
    expect(tvRow).toMatchObject({ platform: 'webos', current: false, lastIp: '192.168.1.40', appVersion: null });
    expect(tvRow.id).toBe((await t.app.services.tokens.verifyAccess(tv.accessToken)).did);
  });

  it('only lists the caller’s own devices', async () => {
    const alice = await t.createUser();
    await t.createUser();
    const list = (await req('GET', '/devices', alice.token)).json<Device[]>();
    expect(list.map((d) => d.id)).toEqual([alice.deviceId]);
  });

  it('revokes a device: its sessions die, its access token stops working immediately', async () => {
    const u = await t.createUser();
    const tv = await signIn(u.user.email, u.password, { name: 'Living room TV', platform: 'android_tv' });
    const tvDevice = (await t.app.services.tokens.verifyAccess(tv.accessToken)).did;
    // Prime the auth plugin's session cache so we prove it is invalidated.
    expect((await req('GET', '/auth/me', tv.accessToken)).statusCode).toBe(200);

    const res = await req('DELETE', `/devices/${tvDevice}`, u.token);
    expect(res.json()).toEqual({ ok: true });
    expect((await req('GET', '/auth/me', tv.accessToken)).statusCode).toBe(401);
    expect((await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken })).statusCode).toBe(401);
    const [row] = await t.db.select().from(devices).where(eq(devices.id, tvDevice));
    expect(row!.revokedAt).toBeInstanceOf(Date);
    expect((await req('GET', '/devices', u.token)).json<Device[]>().map((d) => d.id)).toEqual([u.deviceId]);
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'device.revoke'))).toHaveLength(1);
    // The caller's own session is untouched; revoking again is a 404.
    expect((await req('GET', '/auth/me', u.token)).statusCode).toBe(200);
    expect((await req('DELETE', `/devices/${tvDevice}`, u.token)).statusCode).toBe(404);
  });

  it('stops streams playing on a revoked device', async () => {
    const u = await t.createUser();
    const tv = await signIn(u.user.email, u.password, { name: 'TV', platform: 'apple_tv' });
    const tvDevice = (await t.app.services.tokens.verifyAccess(tv.accessToken)).did;
    const stopped: string[] = [];
    const original = t.app.services.playback.stopSession;
    t.app.services.playback.stopSession = async (id) => {
      stopped.push(id);
    };
    try {
      const [lib] = await t.db
        .insert(libraries)
        .values({ name: 'Movies', type: 'movies', paths: ['/media/movies'], metadataProvider: 'tmdb' })
        .returning();
      const [title] = await t.db
        .insert(titles)
        .values({ libraryId: lib!.id, type: 'movie', title: 'Test', sortTitle: 'test' })
        .returning();
      const [file] = await t.db
        .insert(mediaFiles)
        .values({ libraryId: lib!.id, titleId: title!.id, path: '/media/movies/t.mkv', sizeBytes: 1, mtimeMs: 1 })
        .returning();
      const base = { userId: u.user.id, profileId: u.profileId, mediaFileId: file!.id, titleId: title!.id, method: 'direct_play' as const };
      const [onTv] = await t.db.insert(playbackSessions).values({ ...base, deviceId: tvDevice }).returning();
      // Streams on other devices, and already-ended ones, are left alone.
      await t.db.insert(playbackSessions).values({ ...base, deviceId: u.deviceId });
      await t.db.insert(playbackSessions).values({ ...base, deviceId: tvDevice, endedAt: new Date(), state: 'ended' });
      await req('DELETE', `/devices/${tvDevice}`, u.token);
      expect(stopped).toEqual([onTv!.id]);
    } finally {
      t.app.services.playback.stopSession = original;
    }
  });

  it("returns 404 for another account's device and leaves it signed in (no IDOR)", async () => {
    const alice = await t.createUser();
    const bob = await t.createUser();
    const res = await req('DELETE', `/devices/${bob.deviceId}`, alice.token);
    expect(res.statusCode).toBe(404);
    expect((await req('GET', '/auth/me', bob.token)).statusCode).toBe(200);
    expect((await req('DELETE', '/devices/not-a-uuid', alice.token)).statusCode).toBe(400);
  });

  it('signs out every other device but keeps the current one', async () => {
    const u = await t.createUser();
    const tv = await signIn(u.user.email, u.password, { name: 'TV', platform: 'fire_tv' });
    const tablet = await signIn(u.user.email, u.password, { name: 'Tablet', platform: 'android_tablet' });
    const other = await t.createUser();

    const res = await req('POST', '/devices/sign-out-all', tablet.accessToken);
    expect(res.json()).toEqual({ ok: true });
    expect((await req('GET', '/auth/me', tablet.accessToken)).statusCode).toBe(200);
    expect((await req('GET', '/auth/me', tv.accessToken)).statusCode).toBe(401);
    expect((await req('GET', '/auth/me', u.token)).statusCode).toBe(401);
    expect((await req('GET', '/auth/me', other.token)).statusCode).toBe(200);
    const list = (await req('GET', '/devices', tablet.accessToken)).json<Device[]>();
    expect(list).toEqual([expect.objectContaining({ name: 'Tablet', current: true })]);
  });

  it('requires authentication', async () => {
    expect((await req('GET', '/devices')).statusCode).toBe(401);
    expect((await req('POST', '/devices/sign-out-all')).statusCode).toBe(401);
  });
});
