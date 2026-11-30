import { and, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESTRICTED_PROFILE_DETAILS } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, devices, profiles, sessions, subscriptions, titles } from '../../db/schema';
import { AppError } from '../../lib/errors';
import { requester, seedLibrary, seedMovie } from './test-support';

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

/**
 * The admin API belongs to the grown-ups of a staff account: a kids or teen (below 18+) profile session of the
 * owner or an admin, or a token still naming a profile that was PIN-locked after it was selected, gets 403 on
 * every admin and owner route (the web dashboard's guard alone was only a client-side check).
 */
describe('admin API: restricted profile sessions', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;
  let admin: TestUser;
  let customer: TestUser;
  let titleId: string;
  let planId: string;

  const MESSAGE = 'The admin dashboard is not available on a restricted profile. Switch to another profile first.';

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null });
    admin = await t.createUser({ role: 'admin', plan: null });
    customer = await t.createUser({ role: 'user', plan: null });
    const lib = await seedLibrary(t);
    titleId = (await seedMovie(t, lib, { title: 'Night Garden', maturityLevel: 16, contentRating: 'PG-13' })).title.id;
    planId = (await t.createPlan({ slug: 'premium', name: 'Premium' })).id;
  });

  /** Representative routes of every module that mounts admin routes (admin, billing, library, metadata). */
  const routes = (): Array<['GET' | 'POST' | 'PATCH', string, unknown?]> => [
    ['GET', '/admin/stats'],
    ['GET', '/admin/users'],
    ['GET', `/admin/users/${customer.user.id}`],
    ['PATCH', `/admin/titles/${titleId}`, { maturityLevel: 0, contentRating: 'G' }],
    ['POST', `/admin/users/${customer.user.id}/subscription`, { planId }],
    ['GET', '/admin/plans'],
    ['GET', '/admin/settings'],
    ['PATCH', '/admin/settings', { 'server.name': 'Renamed by a kid' }],
    ['GET', '/admin/audit'],
    ['GET', '/admin/libraries'],
    ['GET', '/admin/fs/browse'],
    ['GET', '/admin/media-files'],
    ['GET', '/admin/metadata/status'],
  ];

  /** An access token of `staff`'s session with `profileId` selected in the token (`pid`). */
  const tokenFor = (staff: TestUser, profileId: string | null) =>
    t.app.services.tokens.signAccess({
      sub: staff.user.id,
      role: staff.user.role,
      sid: staff.sessionId,
      did: staff.deviceId,
      pid: profileId,
    });

  async function addProfile(staff: TestUser, values: Partial<typeof profiles.$inferInsert>) {
    const [row] = await t.db
      .insert(profiles)
      .values({ userId: staff.user.id, name: `P-${Math.random().toString(36).slice(2, 8)}`, ...values })
      .returning();
    return row!;
  }

  async function expectRefusedEverywhere(token: string, who: string) {
    for (const [method, url, body] of routes()) {
      const res = await req(method, url, token, body);
      expect(res.statusCode, `${who}: ${method} ${url}`).toBe(403);
      expect(res.json().error, `${who}: ${method} ${url}`).toEqual({
        code: 'forbidden',
        message: MESSAGE,
        details: RESTRICTED_PROFILE_DETAILS,
      });
    }
  }

  async function expectNothingChanged() {
    const [title] = await t.db.select().from(titles).where(eq(titles.id, titleId));
    expect(title).toMatchObject({ maturityLevel: 16, contentRating: 'PG-13' });
    expect(await t.db.select().from(subscriptions).where(eq(subscriptions.userId, customer.user.id))).toEqual([]);
    expect(await t.app.services.settings.get('server.name')).toBe('ViauCloudy');
  }

  it('refuses a kids profile session of the owner and of an admin on every admin route, changing nothing', async () => {
    for (const staff of [owner, admin]) {
      const kids = await addProfile(staff, { isKids: true, maturityLevel: 7 });
      await expectRefusedEverywhere(await tokenFor(staff, kids.id), `${staff.user.role} kids`);
    }
    await expectNothingChanged();
  });

  it('refuses a teen (13+, not kids) profile session the same way (authz-1)', async () => {
    for (const staff of [owner, admin]) {
      const teen = await addProfile(staff, { isKids: false, maturityLevel: 13 });
      await expectRefusedEverywhere(await tokenFor(staff, teen.id), `${staff.user.role} teen`);
    }
    await expectNothingChanged();
  });

  it('refuses a stale token on a profile PIN-locked after it was selected, until a fresh selection', async () => {
    // The owner's grown-up profile gets a PIN from another device: that clears this session's selection, while
    // the access token in the client's memory still names the profile for up to 15 minutes.
    const before = await req('GET', '/admin/stats', owner.token);
    expect(before.statusCode).toBe(200);
    await t.db.update(profiles).set({ pinHash: 'hash-of-a-new-pin' }).where(eq(profiles.id, owner.profileId));
    await t.db.update(sessions).set({ profileId: null }).where(eq(sessions.id, owner.sessionId));
    await expectRefusedEverywhere(owner.token, 'owner stale PIN');
    await expectNothingChanged();

    // Selecting it again (with the PIN) makes it the session's profile: a locked 18+ profile is fine then.
    await t.db.update(sessions).set({ profileId: owner.profileId }).where(eq(sessions.id, owner.sessionId));
    expect((await req('GET', '/admin/stats', owner.token)).statusCode).toBe(200);
    // And the token the next refresh issues (no profile) works all along.
    await t.db.update(sessions).set({ profileId: null }).where(eq(sessions.id, owner.sessionId));
    expect((await req('GET', '/admin/stats', owner.accountToken)).statusCode).toBe(200);
  });

  it('applies a lowered maturity level at once (no cache)', async () => {
    expect((await req('GET', '/admin/users', admin.token)).statusCode).toBe(200);
    await t.db.update(profiles).set({ maturityLevel: 16 }).where(eq(profiles.id, admin.profileId));
    expect((await req('GET', '/admin/users', admin.token)).statusCode).toBe(403);
  });

  it('keeps working without a profile and with an adult profile (also PIN-locked and selected)', async () => {
    const lockedAdult = await addProfile(owner, { pinHash: 'hash', maturityLevel: 18 });
    await t.db.update(sessions).set({ profileId: lockedAdult.id }).where(eq(sessions.id, owner.sessionId));
    const tokens: Array<[string, string]> = [
      ['owner, no profile', owner.accountToken],
      ['owner, PIN-locked adult profile selected', await tokenFor(owner, lockedAdult.id)],
      ['admin, no profile', admin.accountToken],
      ['admin, adult profile', admin.token],
    ];
    for (const [who, token] of tokens) {
      for (const [method, url] of routes().filter(([m]) => m === 'GET')) {
        const res = await req(method, url, token);
        expect(res.statusCode, `${who}: ${method} ${url}`).toBe(200);
      }
    }
    // Writes, including owner-only ones (secrets) for the owner.
    expect((await req('PATCH', `/admin/titles/${titleId}`, owner.accountToken, { maturityLevel: 13 })).statusCode).toBe(200);
    expect((await req('POST', `/admin/users/${customer.user.id}/subscription`, admin.token, { planId })).statusCode).toBe(200);
    expect((await req('PATCH', '/admin/settings', owner.accountToken, { 'metadata.tmdbApiKey': 'abc' })).statusCode).toBe(200);
  });

  /** A device of `staff`'s account signed in with the password, as a TV does (no profile selected yet). */
  async function signIn(staff: TestUser, name = 'Living room TV') {
    const res = await req('POST', '/auth/login', undefined, {
      email: staff.user.email,
      password: staff.password,
      device: { name, platform: 'tizen' },
    });
    expect(res.statusCode, res.body).toBe(200);
    const { accessToken, refreshToken } = res.json<{ accessToken: string; refreshToken: string }>();
    const claims = await t.app.services.tokens.verifyAccess(accessToken);
    return { signInToken: accessToken, refreshToken, sessionId: claims.sid, deviceId: claims.did };
  }

  /** POST /auth/profile: the access token of the switched session. */
  async function select(token: string, profileId: string, pin?: string) {
    const res = await req('POST', '/auth/profile', token, { profileId, ...(pin ? { pin } : {}) });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

  const sessionRow = async (id: string) => (await t.db.select().from(sessions).where(eq(sessions.id, id)))[0]!;

  async function newTvCode(): Promise<string> {
    const res = await req('POST', '/auth/device-code', undefined, { device: { name: 'Bedroom TV', platform: 'tizen' } });
    return res.json<{ userCode: string }>().userCode;
  }

  describe('a PIN set or changed on a kids or teen profile another device has selected', () => {
    const KINDS = [
      ['kids', { isKids: true, maturityLevel: 7 }],
      ['teen', { isKids: false, maturityLevel: 13 }],
    ] as const;

    it('signs that device out: its refresh answers 401 (never profileId null), every token of it stops', async () => {
      for (const staff of [owner, admin]) {
        for (const [kind, values] of KINDS) {
          const who = `${staff.user.role} ${kind}`;
          const child = await addProfile(staff, values);
          const tv = await signIn(staff);
          const tvToken = await select(tv.signInToken, child.id);
          expect((await req('GET', '/admin/users', tvToken)).statusCode, who).toBe(403);

          // A grown-up on their own phone locks the child's profile, e.g. against a younger sibling.
          const set = await req('PUT', `/profiles/${child.id}/pin`, staff.token, { pin: '5555', password: staff.password });
          expect(set.statusCode, who).toBe(200);

          // The TV cannot refresh into a profile-less (grown-up) session: it is signed out.
          const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken });
          expect(refreshed.statusCode, who).toBe(401);
          expect(refreshed.json().profileId, who).toBeUndefined();
          expect((await sessionRow(tv.sessionId)).revokedAt, who).not.toBeNull();
          const [device] = await t.db.select().from(devices).where(eq(devices.id, tv.deviceId));
          expect(device!.revokedAt, who).not.toBeNull();
          const userCode = await newTvCode();
          for (const token of [tvToken, tv.signInToken]) {
            expect((await req('GET', '/admin/users', token)).statusCode, who).toBe(401);
            expect((await req('GET', '/admin/settings', token)).statusCode, who).toBe(401);
            expect((await req('POST', '/profiles', token, { name: `Escape ${who}` })).statusCode, who).toBe(401);
            expect((await req('POST', '/auth/device-code/approve', token, { userCode, approve: true })).statusCode, who).toBe(401);
          }

          // The grown-up's own session keeps its profile and its rights.
          expect((await sessionRow(staff.sessionId)).profileId, who).toBe(staff.profileId);
          expect((await req('GET', '/admin/users', staff.token)).statusCode, who).toBe(200);
          const [entry] = await t.db
            .select()
            .from(auditLog)
            .where(and(eq(auditLog.action, 'profile.pin_set'), eq(auditLog.targetId, child.id)));
          expect(JSON.parse(entry!.meta!), who).toEqual({ revokedSessions: 1 });
        }
      }
      const escaped = await t.db.select().from(profiles);
      expect(escaped.filter((p) => p.name.startsWith('Escape'))).toEqual([]);
      await expectNothingChanged();
    });

    it('also when the PIN is changed: the device that entered the old one is signed out', async () => {
      for (const [kind, values] of KINDS) {
        const child = await addProfile(owner, values);
        expect((await req('PUT', `/profiles/${child.id}/pin`, owner.token, { pin: '1111', password: owner.password })).statusCode).toBe(200);
        const tv = await signIn(owner);
        const tvToken = await select(tv.signInToken, child.id, '1111');

        const changed = await req('PUT', `/profiles/${child.id}/pin`, owner.token, { pin: '2222', password: owner.password });
        expect(changed.statusCode, kind).toBe(200);
        expect((await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken })).statusCode, kind).toBe(401);
        expect((await req('GET', '/admin/stats', tvToken)).statusCode, kind).toBe(401);
        expect((await req('GET', '/admin/stats', tv.signInToken)).statusCode, kind).toBe(401);
      }
    });

    it('also signs out a device that switches to the profile while the PIN is being set', async () => {
      const kid = await addProfile(owner, { isKids: true, maturityLevel: 7 });
      const tv = await signIn(owner);

      // The TV's profile switch (POST /auth/profile ends with this update) is still uncommitted when the PIN is set.
      const other = new pg.Client({ connectionString: t.config.databaseUrl });
      await other.connect();
      try {
        await other.query('begin');
        await other.query('update sessions set profile_id = $1 where id = $2', [kid.id, tv.sessionId]);
        const setting = req('PUT', `/profiles/${kid.id}/pin`, owner.token, { pin: '5555', password: owner.password });
        // Commit the switch only once the PIN transaction waits on a lock it holds (the FK key-share lock).
        await waitForLockWaiter(other);
        await other.query('commit');
        expect((await setting).statusCode).toBe(200);
      } finally {
        await other.end();
      }
      expect((await sessionRow(tv.sessionId)).revokedAt).not.toBeNull();
      expect((await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken })).statusCode).toBe(401);
      expect((await req('GET', '/admin/users', tv.signInToken)).statusCode).toBe(401);
    });

    it('an 18+ profile keeps the old behaviour: back to "Who\'s watching?", where staff rights apply again', async () => {
      const adult = await addProfile(owner, { maturityLevel: 18 });
      const tv = await signIn(owner);
      const tvToken = await select(tv.signInToken, adult.id);
      expect((await req('PUT', `/profiles/${adult.id}/pin`, owner.token, { pin: '5555', password: owner.password })).statusCode).toBe(200);

      // Its token of the now locked, no longer selected profile is refused…
      expect((await req('GET', '/admin/users', tvToken)).statusCode).toBe(403);
      // …and its next refresh carries no profile: the grown-up signed in with the password.
      const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: tv.refreshToken });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json().profileId).toBeNull();
      expect((await req('GET', '/admin/users', refreshed.json().accessToken)).statusCode).toBe(200);
      expect((await sessionRow(tv.sessionId)).revokedAt).toBeNull();
      const [entry] = await t.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, 'profile.pin_set'), eq(auditLog.targetId, adult.id)));
      expect(JSON.parse(entry!.meta!)).toEqual({ unselectedSessions: 1 });
    });
  });

  describe("the session's current profile counts, not only the one its token names", () => {
    it('refuses earlier tokens (no profile, unlocked adult) once the session switched to a kids profile', async () => {
      for (const staff of [owner, admin]) {
        const who = staff.user.role;
        const adult = await addProfile(staff, { maturityLevel: 18 });
        const kid = await addProfile(staff, { isKids: true, maturityLevel: 7 });
        const device = await signIn(staff, 'Laptop');
        expect((await req('GET', '/admin/users', device.signInToken)).statusCode, who).toBe(200);
        const adultToken = await select(device.signInToken, adult.id);
        expect((await req('GET', '/admin/users', adultToken)).statusCode, who).toBe(200);
        const kidToken = await select(adultToken, kid.id);

        const userCode = await newTvCode();
        for (const [label, token] of [['sign-in', device.signInToken], ['adult', adultToken], ['kids', kidToken]] as const) {
          for (const [method, url, body] of routes()) {
            const res = await req(method, url, token, body);
            expect(res.statusCode, `${who} ${label}: ${method} ${url}`).toBe(403);
            expect(res.json().error.details, `${who} ${label}: ${method} ${url}`).toEqual(RESTRICTED_PROFILE_DETAILS);
          }
          expect((await req('POST', '/profiles', token, { name: `Escape ${who} ${label}` })).statusCode, `${who} ${label}`).toBe(403);
          const approve = await req('POST', '/auth/device-code/approve', token, { userCode, approve: true });
          expect(approve.statusCode, `${who} ${label}`).toBe(403);
        }

        // Switching back to the (unlocked) adult profile restores the earlier tokens too.
        await select(kidToken, adult.id);
        expect((await req('GET', '/admin/users', device.signInToken)).statusCode, who).toBe(200);
        expect((await req('GET', '/admin/users', kidToken)).statusCode, who).toBe(403);
      }
      expect((await t.db.select().from(profiles)).filter((p) => p.name.startsWith('Escape'))).toEqual([]);
      await expectNothingChanged();
    });

    it('refuses a token naming a deleted profile (fails closed)', async () => {
      // The kid switched from KidA to KidB (no PIN needed) and kept KidA's token; then a grown-up deleted KidA. The
      // session is not signed out (it has KidB selected).
      const kidA = await addProfile(owner, { name: 'KidA', isKids: true, maturityLevel: 7 });
      const kidB = await addProfile(owner, { name: 'KidB', isKids: true, maturityLevel: 7 });
      const tablet = await signIn(owner, 'Kids tablet');
      const kidAToken = await select(tablet.signInToken, kidA.id);
      await select(kidAToken, kidB.id);
      expect((await req('DELETE', `/profiles/${kidA.id}`, owner.token)).statusCode).toBe(200);
      expect((await sessionRow(tablet.sessionId)).revokedAt).toBeNull();
      await expectRefusedEverywhere(kidAToken, 'deleted kids profile');
      expect((await req('POST', '/profiles', kidAToken, { name: 'Escape' })).statusCode).toBe(403);

      // Even when the session has nothing restricted selected, a deleted profile's token is not trusted; the
      // refreshed token (the session's current state) is.
      const guest = await addProfile(owner, { name: 'Guest', maturityLevel: 18 });
      const laptop = await signIn(owner, 'Laptop');
      const guestToken = await select(laptop.signInToken, guest.id);
      expect((await req('DELETE', `/profiles/${guest.id}`, owner.token)).statusCode).toBe(200);
      expect((await sessionRow(laptop.sessionId)).profileId).toBeNull();
      await expectRefusedEverywhere(guestToken, 'deleted adult profile');
      const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: laptop.refreshToken });
      expect(refreshed.json().profileId).toBeNull();
      expect((await req('GET', '/admin/users', refreshed.json().accessToken)).statusCode).toBe(200);
      await expectNothingChanged();
    });
  });

  it('a customer (not staff) still gets the plain staff refusal, kids profile or not', async () => {
    const kids = await addProfile(customer, { isKids: true, maturityLevel: 7 });
    for (const token of [customer.token, await tokenFor(customer, kids.id)]) {
      const res = await req('GET', '/admin/stats', token);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toEqual({ code: 'forbidden', message: 'Admin access required' });
    }
  });

  describe('requireOwner (owner-only hook)', () => {
    const run = (auth: FastifyRequest['auth']) =>
      (t.app.requireOwner as unknown as (req: FastifyRequest, reply: FastifyReply) => Promise<void>).call(
        t.app,
        { auth } as FastifyRequest,
        {} as FastifyReply,
      );
    const authOf = (u: TestUser, profileId: string | null) => ({
      userId: u.user.id,
      role: u.user.role,
      sessionId: u.sessionId,
      deviceId: u.deviceId,
      profileId,
    });

    it('refuses kids, teen and stale PIN-locked profile sessions of the owner with the restricted 403', async () => {
      const kids = await addProfile(owner, { isKids: true, maturityLevel: 7 });
      const teen = await addProfile(owner, { maturityLevel: 13 });
      const locked = await addProfile(owner, { pinHash: 'hash' }); // not selected by the session
      for (const pid of [kids.id, teen.id, locked.id]) {
        const err = await run(authOf(owner, pid)).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AppError);
        expect(err).toMatchObject({ statusCode: 403, code: 'forbidden', message: MESSAGE, details: RESTRICTED_PROFILE_DETAILS });
      }
    });

    it('refuses an owner token without a profile, or of an adult profile, once the session has a kids profile', async () => {
      const kids = await addProfile(owner, { isKids: true, maturityLevel: 7 });
      await t.db.update(sessions).set({ profileId: kids.id }).where(eq(sessions.id, owner.sessionId));
      for (const pid of [null, owner.profileId]) {
        await expect(run(authOf(owner, pid))).rejects.toMatchObject({ statusCode: 403, details: RESTRICTED_PROFILE_DETAILS });
      }
      // A profile that no longer exists.
      await t.db.update(sessions).set({ profileId: null }).where(eq(sessions.id, owner.sessionId));
      await t.db.delete(profiles).where(eq(profiles.id, kids.id));
      await expect(run(authOf(owner, kids.id))).rejects.toMatchObject({ statusCode: 403, details: RESTRICTED_PROFILE_DETAILS });
      await expect(run(authOf(owner, null))).resolves.toBeUndefined();
    });

    it('lets the owner in without a profile or with an adult profile; refuses admins', async () => {
      await expect(run(authOf(owner, null))).resolves.toBeUndefined();
      await expect(run(authOf(owner, owner.profileId))).resolves.toBeUndefined();
      await expect(run(authOf(admin, null))).rejects.toMatchObject({ statusCode: 403, message: 'Owner access required' });
      await expect(run(null)).rejects.toMatchObject({ statusCode: 401 });
    });
  });
});
