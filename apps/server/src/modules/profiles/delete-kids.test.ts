import { and, eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Profile } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, devices, profiles, sessions } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';

/** Resolves once another backend of this database waits on a lock (i.e. on one `client` holds). */
async function waitForLockWaiter(client: pg.Client, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock' and pid <> pg_backend_pid()`,
    );
    if (rows[0]!.n > 0) return;
    if (Date.now() > until) throw new Error('no backend started waiting on a lock');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Deleting a profile while other devices have it selected. */
describe('profiles: delete a profile that other devices have selected', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const req = (method: 'GET' | 'POST' | 'DELETE', url: string, token?: string, payload?: unknown) =>
    t.app.inject({ method, url: `/api/v1${url}`, headers: token ? t.bearer(token) : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });

  /** Signs the account in on another device with `profileId` selected; returns its access + refresh token. */
  async function deviceWithProfile(u: TestUser, profileId: string, name = 'Tablet') {
    const [device] = await t.db.insert(devices).values({ userId: u.user.id, name, platform: 'android' }).returning();
    const refreshToken = randomToken();
    const [session] = await t.db
      .insert(sessions)
      .values({
        userId: u.user.id,
        deviceId: device!.id,
        profileId,
        refreshTokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
      .returning();
    const accessToken = await t.app.services.tokens.signAccess({ sub: u.user.id, role: u.user.role, sid: session!.id, did: device!.id, pid: profileId });
    return { deviceId: device!.id, sessionId: session!.id, accessToken, refreshToken };
  }

  const sessionRow = async (id: string) => (await t.db.select().from(sessions).where(eq(sessions.id, id)))[0]!;
  const deviceRow = async (id: string) => (await t.db.select().from(devices).where(eq(devices.id, id)))[0]!;

  it('signs out the devices that have a deleted kids profile selected', async () => {
    const parent = await t.createUser();
    const kid = (await req('POST', '/profiles', parent.token, { name: 'Kid', isKids: true })).json<Profile>();
    const tablet = await deviceWithProfile(parent, kid.id, 'Kids tablet');
    const tv = await deviceWithProfile(parent, parent.profileId, 'Living room TV');
    expect((await req('GET', '/auth/me', tablet.accessToken)).statusCode).toBe(200);

    expect((await req('DELETE', `/profiles/${kid.id}`, parent.token)).json()).toEqual({ ok: true });

    // The tablet is signed out at once: its access token and its refresh token stop working.
    expect((await sessionRow(tablet.sessionId)).revokedAt).not.toBeNull();
    expect((await deviceRow(tablet.deviceId)).revokedAt).not.toBeNull();
    expect((await req('GET', '/auth/me', tablet.accessToken)).statusCode).toBe(401);
    const refresh = await req('POST', '/auth/refresh', undefined, { refreshToken: tablet.refreshToken });
    expect(refresh.statusCode).toBe(401);

    // Everyone else stays signed in.
    expect((await req('GET', '/auth/me', parent.token)).statusCode).toBe(200);
    expect((await req('GET', '/auth/me', tv.accessToken)).statusCode).toBe(200);
    expect((await sessionRow(tv.sessionId)).revokedAt).toBeNull();

    const [entry] = await t.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'profile.delete'), eq(auditLog.targetId, kid.id)));
    expect(JSON.parse(entry!.meta!)).toEqual({ isKids: true, restricted: true, revokedSessions: 1 });
  });

  it('also signs out a device that switches to the kids profile while the delete is running', async () => {
    const parent = await t.createUser();
    const kid = (await req('POST', '/profiles', parent.token, { name: 'Kid', isKids: true })).json<Profile>();
    const tv = await deviceWithProfile(parent, parent.profileId, 'Living room TV');

    // The TV's profile switch (POST /auth/profile does this update) is still uncommitted when the delete starts.
    const other = new pg.Client({ connectionString: t.config.databaseUrl });
    await other.connect();
    try {
      await other.query('begin');
      await other.query('update sessions set profile_id = $1 where id = $2', [kid.id, tv.sessionId]);
      const deleting = req('DELETE', `/profiles/${kid.id}`, parent.token);
      // Commit the switch only once the delete transaction waits on a lock it holds (the FK key-share lock).
      await waitForLockWaiter(other);
      await other.query('commit');
      expect((await deleting).statusCode).toBe(200);
    } finally {
      await other.end();
    }

    expect((await sessionRow(tv.sessionId)).revokedAt).not.toBeNull();
    expect((await req('GET', '/auth/me', tv.accessToken)).statusCode).toBe(401);
    expect((await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken })).statusCode).toBe(401);
  });

  it('selecting a profile that another device deletes meanwhile answers 404, not 500', async () => {
    const owner = await t.createUser();
    const guest = (await req('POST', '/profiles', owner.token, { name: 'Guest' })).json<Profile>();

    // The delete is still uncommitted when POST /auth/profile looks the profile up (and finds it).
    const other = new pg.Client({ connectionString: t.config.databaseUrl });
    await other.connect();
    try {
      await other.query('begin');
      await other.query('delete from profiles where id = $1', [guest.id]);
      const selecting = req('POST', '/auth/profile', owner.accountToken, { profileId: guest.id });
      // Its session update waits on the deleted row (FK check) until the delete commits.
      await waitForLockWaiter(other);
      await other.query('commit');
      const res = await selecting;
      expect(res.statusCode, res.body).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    } finally {
      await other.end();
    }
    expect((await sessionRow(owner.sessionId)).profileId).toBe(owner.profileId);
  });

  it('keeps today’s behaviour for adult profiles: the selection is cleared, the device stays signed in', async () => {
    const owner = await t.createUser();
    const guest = (await req('POST', '/profiles', owner.token, { name: 'Guest' })).json<Profile>();
    const laptop = await deviceWithProfile(owner, guest.id, 'Laptop');

    expect((await req('DELETE', `/profiles/${guest.id}`, owner.token)).statusCode).toBe(200);

    const row = await sessionRow(laptop.sessionId);
    expect(row.revokedAt).toBeNull();
    expect(row.profileId).toBeNull();
    expect((await deviceRow(laptop.deviceId)).revokedAt).toBeNull();
    const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: laptop.refreshToken });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json().profileId).toBeNull();
  });

  it('does not touch other accounts or sessions that selected another kids profile', async () => {
    const parent = await t.createUser();
    const first = (await req('POST', '/profiles', parent.token, { name: 'Kid one', isKids: true })).json<Profile>();
    const second = (await req('POST', '/profiles', parent.token, { name: 'Kid two', isKids: true })).json<Profile>();
    const tablet = await deviceWithProfile(parent, second.id);
    const neighbour = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });

    expect((await req('DELETE', `/profiles/${first.id}`, parent.token)).statusCode).toBe(200);
    expect((await sessionRow(tablet.sessionId)).revokedAt).toBeNull();
    expect((await sessionRow(neighbour.sessionId)).revokedAt).toBeNull();
    expect(await t.db.select().from(profiles).where(eq(profiles.id, second.id))).toHaveLength(1);
  });
});
