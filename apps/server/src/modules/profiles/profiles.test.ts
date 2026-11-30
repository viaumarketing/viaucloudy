import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AvatarList, Profile } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { auditLog, libraries, mediaFiles, playbackSessions, profiles, sessions, titles } from '../../db/schema';
import { verifyPassword } from '../../lib/passwords';
import { AVATARS } from './avatars';

describe('profiles module', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const req = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, token?: string, payload?: unknown) =>
    t.app.inject({ method, url: `/api/v1${url}`, payload: payload as object, headers: token ? t.bearer(token) : {} });

  describe('list & create', () => {
    it('lists the account profiles in order, without PIN hashes', async () => {
      const u = await t.createUser();
      const a = await req('POST', '/profiles', u.token, { name: 'Anna' });
      const b = await req('POST', '/profiles', u.token, { name: 'Ben', isKids: true });
      expect(a.statusCode).toBe(200);
      expect(b.statusCode).toBe(200);
      const res = await req('GET', '/profiles', u.accountToken);
      expect(res.statusCode).toBe(200);
      const list = res.json<Profile[]>();
      expect(list.map((p) => p.name)).toEqual([expect.stringMatching(/^Profile/), 'Anna', 'Ben']);
      for (const p of list) {
        expect(p).not.toHaveProperty('pinHash');
        expect(p.avatarUrl).toMatch(/^\/api\/v1\/profiles\/avatars\/avatar-\d{2}\.svg$/);
      }
    });

    it('applies defaults: adults 18+, kids 7+ with a kids avatar, distinct avatars', async () => {
      const u = await t.createUser();
      const adult = (await req('POST', '/profiles', u.token, { name: 'Grown-up' })).json<Profile>();
      expect(adult).toMatchObject({ isKids: false, maturityLevel: 18, hasPin: false, language: 'en', autoplayNextEpisode: true });
      expect(adult.avatar).not.toBe('avatar-01'); // the first profile already has avatar-01
      const kid = (await req('POST', '/profiles', u.token, { name: 'Little one', isKids: true })).json<Profile>();
      expect(kid).toMatchObject({ isKids: true, maturityLevel: 7 });
      expect(AVATARS.find((a) => a.key === kid.avatar)?.category).toBe('kids');
    });

    it('caps kids profiles at maturity 7 and validates levels / avatars / names', async () => {
      const u = await t.createUser();
      const kid = (await req('POST', '/profiles', u.token, { name: 'Teen?', isKids: true, maturityLevel: 16 })).json<Profile>();
      expect(kid.maturityLevel).toBe(7);
      const toddler = (await req('POST', '/profiles', u.token, { name: 'Toddler', isKids: true, maturityLevel: 0 })).json<Profile>();
      expect(toddler.maturityLevel).toBe(0);

      expect((await req('POST', '/profiles', u.token, { name: 'Bad', maturityLevel: 12 })).statusCode).toBe(400);
      expect((await req('POST', '/profiles', u.token, { name: 'Bad', avatar: 'avatar-99' })).statusCode).toBe(400);
      expect((await req('POST', '/profiles', u.token, { name: '   ' })).statusCode).toBe(400);
      expect((await req('POST', '/profiles', u.token, { name: 'x'.repeat(31) })).statusCode).toBe(400);
      expect((await req('POST', '/profiles', u.token, { name: 'Lang', language: 'english!' })).statusCode).toBe(400);
      const dup = await req('POST', '/profiles', u.token, { name: 'TODDLER' });
      expect(dup.statusCode).toBe(409);
    });

    it('enforces the plan profile limit (403 profile_limit_reached)', async () => {
      const u = await t.createUser({ plan: { slug: 'duo', maxProfiles: 2 } });
      expect((await req('POST', '/profiles', u.token, { name: 'Second' })).statusCode).toBe(200);
      const third = await req('POST', '/profiles', u.token, { name: 'Third' });
      expect(third.statusCode).toBe(403);
      expect(third.json().error).toMatchObject({ code: 'profile_limit_reached', details: { maxProfiles: 2 } });
    });

    it('gives non-subscribers a single profile and staff five', async () => {
      const free = await t.createUser({ plan: null });
      expect((await req('POST', '/profiles', free.token, { name: 'Extra' })).json().error.code).toBe('profile_limit_reached');
      const owner = await t.createUser({ plan: null, role: 'owner' });
      for (const name of ['B', 'C', 'D', 'E']) expect((await req('POST', '/profiles', owner.token, { name })).statusCode).toBe(200);
      expect((await req('POST', '/profiles', owner.token, { name: 'F' })).statusCode).toBe(403);
    });

    it('does not overshoot the limit under concurrent creates', async () => {
      const u = await t.createUser({ plan: { slug: 'trio', maxProfiles: 3 } });
      const results = await Promise.all(['A', 'B', 'C', 'D'].map((name) => req('POST', '/profiles', u.token, { name })));
      expect(results.filter((r) => r.statusCode === 200)).toHaveLength(2);
      expect(await t.db.select().from(profiles).where(eq(profiles.userId, u.user.id))).toHaveLength(3);
    });

    it('requires authentication', async () => {
      expect((await req('GET', '/profiles')).statusCode).toBe(401);
      expect((await req('POST', '/profiles', undefined, { name: 'X' })).statusCode).toBe(401);
    });
  });

  describe('update', () => {
    it('updates preferences partially', async () => {
      const u = await t.createUser();
      const res = await req('PATCH', `/profiles/${u.profileId}`, u.token, {
        name: 'Renamed',
        avatar: 'avatar-13',
        subtitleLanguage: 'es',
        audioLanguage: 'pt-BR',
        autoplayPreviews: false,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        name: 'Renamed',
        avatar: 'avatar-13',
        avatarUrl: '/api/v1/profiles/avatars/avatar-13.svg',
        subtitleLanguage: 'es',
        audioLanguage: 'pt-BR',
        autoplayPreviews: false,
        autoplayNextEpisode: true,
        maturityLevel: 18,
      });
      const off = await req('PATCH', `/profiles/${u.profileId}`, u.token, { subtitleLanguage: null });
      expect(off.json().subtitleLanguage).toBeNull();
    });

    it('caps maturity when switching to kids and never lets kids exceed 7', async () => {
      // Account-level token of a session without a profile selected: the grown-up managing profiles.
      const u = await t.createUser();
      await t.db.update(sessions).set({ profileId: null }).where(eq(sessions.id, u.sessionId));
      const token = u.accountToken;
      const kid = (await req('PATCH', `/profiles/${u.profileId}`, token, { isKids: true })).json<Profile>();
      expect(kid).toMatchObject({ isKids: true, maturityLevel: 7 });
      expect((await req('PATCH', `/profiles/${u.profileId}`, token, { maturityLevel: 18 })).json().maturityLevel).toBe(7);
      expect((await req('PATCH', `/profiles/${u.profileId}`, token, { maturityLevel: 0 })).json().maturityLevel).toBe(0);
      const adult = (await req('PATCH', `/profiles/${u.profileId}`, token, { isKids: false, maturityLevel: 16 })).json<Profile>();
      expect(adult).toMatchObject({ isKids: false, maturityLevel: 16 });
      expect((await req('PATCH', `/profiles/${u.profileId}`, token, { maturityLevel: 15 })).statusCode).toBe(400);
    });

    it("cannot touch another account's profile (404) and rejects name clashes", async () => {
      const alice = await t.createUser();
      const bob = await t.createUser();
      const res = await req('PATCH', `/profiles/${bob.profileId}`, alice.token, { name: 'Pwned' });
      expect(res.statusCode).toBe(404);
      const [bobProfile] = await t.db.select().from(profiles).where(eq(profiles.id, bob.profileId));
      expect(bobProfile!.name).not.toBe('Pwned');

      await req('POST', '/profiles', alice.token, { name: 'Second' });
      expect((await req('PATCH', `/profiles/${alice.profileId}`, alice.token, { name: 'second' })).statusCode).toBe(409);
      // Two profiles renamed to the same new name at once: exactly one wins.
      const third = (await req('POST', '/profiles', alice.token, { name: 'Third' })).json<Profile>();
      const [second] = (await req('GET', '/profiles', alice.token)).json<Profile[]>().filter((p) => p.name === 'Second');
      const race = await Promise.all(
        [second!.id, third.id].map((id) => req('PATCH', `/profiles/${id}`, alice.token, { name: 'Same Name' })),
      );
      expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      // Changing only the case of your own name is fine.
      const [current] = await t.db.select().from(profiles).where(eq(profiles.id, alice.profileId));
      const own = await req('PATCH', `/profiles/${alice.profileId}`, alice.token, { name: current!.name.toUpperCase() });
      expect(own.statusCode).toBe(200);
      expect(own.json<Profile>().name).toBe(current!.name.toUpperCase());
    });
  });

  describe('kids profile sessions', () => {
    /** An account whose session has its kids profile selected, next to a PIN-locked grown-up profile. */
    async function kidsSession() {
      const u = await t.createUser({ profile: { name: 'Parent' } });
      await req('PUT', `/profiles/${u.profileId}/pin`, u.accountToken, { pin: '4321', password: u.password });
      const kid = (await req('POST', '/profiles', u.accountToken, { name: 'Kid', isKids: true })).json<Profile>();
      // The child's own device (its own session), next to the parent's session that keeps "Parent" selected.
      const tablet = await req('POST', '/auth/login', undefined, {
        email: u.user.email,
        password: u.password,
        device: { name: 'Kids tablet', platform: 'ipados' },
      });
      const selected = await req('POST', '/auth/profile', tablet.json<{ accessToken: string }>().accessToken, { profileId: kid.id });
      expect(selected.statusCode).toBe(200);
      return { u, kid, token: selected.json<{ accessToken: string }>().accessToken };
    }

    it('cannot escape the PIN locks by adding, deleting or loosening profiles', async () => {
      const { u, kid, token } = await kidsSession();
      const add = await req('POST', '/profiles', token, { name: 'Totally a grown-up' });
      expect(add.statusCode).toBe(403);
      expect(add.json().error.code).toBe('forbidden');
      expect((await req('PATCH', `/profiles/${kid.id}`, token, { isKids: false })).statusCode).toBe(403);
      expect((await req('PATCH', `/profiles/${kid.id}`, token, { maturityLevel: 13 })).statusCode).toBe(403);
      expect((await req('PATCH', `/profiles/${u.profileId}`, token, { name: 'Pwned' })).statusCode).toBe(403);
      expect((await req('DELETE', `/profiles/${u.profileId}`, token)).statusCode).toBe(403);

      const rows = await t.db.select().from(profiles).where(eq(profiles.userId, u.user.id));
      expect(rows).toHaveLength(2);
      expect(rows.find((p) => p.id === kid.id)).toMatchObject({ isKids: true, maturityLevel: 7 });
      expect(rows.find((p) => p.id === u.profileId)!.name).toBe('Parent');
    });

    it('may still personalise itself and tighten its own restrictions', async () => {
      const { kid, token } = await kidsSession();
      const res = await req('PATCH', `/profiles/${kid.id}`, token, { name: 'Captain Kid', avatar: 'avatar-26', subtitleLanguage: 'en' });
      expect(res.statusCode).toBe(200);
      expect(res.json<Profile>()).toMatchObject({ name: 'Captain Kid', avatar: 'avatar-26', isKids: true, maturityLevel: 7 });
      expect((await req('PATCH', `/profiles/${kid.id}`, token, { maturityLevel: 0, isKids: true })).json<Profile>().maturityLevel).toBe(0);
      expect((await req('GET', '/profiles', token)).statusCode).toBe(200);
    });

    it('cannot look up or approve TV sign-in codes', async () => {
      const { token } = await kidsSession();
      const code = (await req('POST', '/auth/device-code', undefined, { device: { name: 'TV', platform: 'tizen' } })).json<{
        userCode: string;
      }>();
      expect((await req('GET', `/auth/device-code/${code.userCode}`, token)).statusCode).toBe(403);
      const approve = await req('POST', '/auth/device-code/approve', token, { userCode: code.userCode, approve: true });
      expect(approve.statusCode).toBe(403);
    });

    it('lets grown-up sessions (no profile, or an adult profile) manage profiles as usual', async () => {
      const { u, kid } = await kidsSession();
      expect((await req('PATCH', `/profiles/${kid.id}`, u.token, { isKids: false, maturityLevel: 13 })).statusCode).toBe(200);
      expect((await req('POST', '/profiles', u.token, { name: 'Guest' })).statusCode).toBe(200);
      expect((await req('DELETE', `/profiles/${kid.id}`, u.accountToken)).statusCode).toBe(200);
    });
  });

  describe('restricted (teen) sessions (authz-1)', () => {
    /**
     * A household: the parent's session (adult profile, PIN-locked) and the teen's own device with the teen's
     * 13+ (not kids) profile selected — the default way a teen profile is set up.
     */
    async function household() {
      const u = await t.createUser({ profile: { name: 'Parent' } });
      await req('PUT', `/profiles/${u.profileId}/pin`, u.accountToken, { pin: '4321', password: u.password });
      const teen = (await req('POST', '/profiles', u.token, { name: 'Teen', maturityLevel: 13 })).json<Profile>();
      const kid = (await req('POST', '/profiles', u.token, { name: 'Kid', isKids: true })).json<Profile>();
      const login = async (name: string) =>
        (
          await req('POST', '/auth/login', undefined, { email: u.user.email, password: u.password, device: { name, platform: 'ipados' } })
        ).json<{ accessToken: string }>().accessToken;
      const select = async (token: string, profileId: string) => {
        const res = await req('POST', '/auth/profile', token, { profileId });
        expect(res.statusCode).toBe(200);
        return res.json<{ accessToken: string }>().accessToken;
      };
      const teenToken = await select(await login('Teen phone'), teen.id);
      return { u, teen, kid, teenToken, login, select };
    }

    it('cannot raise its own level, add, delete or edit other profiles', async () => {
      const { u, teen, kid, teenToken } = await household();
      expect((await req('PATCH', `/profiles/${teen.id}`, teenToken, { maturityLevel: 18 })).statusCode).toBe(403);
      expect((await req('POST', '/profiles', teenToken, { name: 'Grown-up', maturityLevel: 18 })).statusCode).toBe(403);
      expect((await req('DELETE', `/profiles/${kid.id}`, teenToken)).statusCode).toBe(403);
      expect((await req('PATCH', `/profiles/${kid.id}`, teenToken, { isKids: false, maturityLevel: 18 })).statusCode).toBe(403);
      expect((await req('PATCH', `/profiles/${u.profileId}`, teenToken, { name: 'Renamed' })).statusCode).toBe(403);
      const rows = await t.db.select().from(profiles).where(eq(profiles.userId, u.user.id));
      expect(rows).toHaveLength(3);
      expect(rows.find((p) => p.id === teen.id)).toMatchObject({ maturityLevel: 13, isKids: false });
      expect(rows.find((p) => p.id === kid.id)).toMatchObject({ maturityLevel: 7, isKids: true });
      expect(rows.find((p) => p.id === u.profileId)!.name).toBe('Parent');
    });

    it('may personalise itself and tighten its own restrictions', async () => {
      const { teen, teenToken } = await household();
      expect((await req('PATCH', `/profiles/${teen.id}`, teenToken, { name: 'T-Rex', isKids: false })).statusCode).toBe(200);
      expect((await req('PATCH', `/profiles/${teen.id}`, teenToken, { maturityLevel: 7 })).json<Profile>().maturityLevel).toBe(7);
      // …and once tightened it stays tight.
      expect((await req('PATCH', `/profiles/${teen.id}`, teenToken, { maturityLevel: 13 })).statusCode).toBe(403);
    });

    it('a kids session that switches to the unlocked teen profile is still restricted', async () => {
      const { kid, teen, login, select } = await household();
      const kidsToken = await select(await login('Kids tablet'), kid.id);
      const teenToken = await select(kidsToken, teen.id);
      expect((await req('POST', '/profiles', teenToken, { name: 'Escape', maturityLevel: 18 })).statusCode).toBe(403);
    });

    it('cannot look up or approve TV sign-in codes', async () => {
      const { teenToken } = await household();
      const code = (await req('POST', '/auth/device-code', undefined, { device: { name: 'TV', platform: 'tizen' } })).json<{ userCode: string }>();
      expect((await req('GET', `/auth/device-code/${code.userCode}`, teenToken)).statusCode).toBe(403);
      expect((await req('POST', '/auth/device-code/approve', teenToken, { userCode: code.userCode, approve: true })).statusCode).toBe(403);
    });

    it('an 18+ profile session and a profile-less session still manage everything', async () => {
      const { u, teen, kid } = await household();
      expect((await req('PATCH', `/profiles/${teen.id}`, u.token, { maturityLevel: 16 })).statusCode).toBe(200);
      expect((await req('POST', '/profiles', u.token, { name: 'Guest' })).statusCode).toBe(200);
      expect((await req('PATCH', `/profiles/${kid.id}`, u.accountToken, { isKids: false, maturityLevel: 13 })).statusCode).toBe(200);
      expect((await req('DELETE', `/profiles/${kid.id}`, u.token)).statusCode).toBe(200);
      const code = (await req('POST', '/auth/device-code', undefined, { device: { name: 'TV', platform: 'tizen' } })).json<{ userCode: string }>();
      expect((await req('POST', '/auth/device-code/approve', u.token, { userCode: code.userCode, approve: true })).statusCode).toBe(200);
    });

    it('deleting a teen profile signs out the devices that have it selected', async () => {
      const { u, teen, teenToken } = await household();
      expect((await req('DELETE', `/profiles/${teen.id}`, u.token)).statusCode).toBe(200);
      expect((await req('GET', '/auth/me', teenToken)).statusCode).toBe(401);
    });
  });

  describe('PIN lock on a profile other devices have selected (auth-4, authz-2)', () => {
    it('sends those devices back to the profile picker and stops their access tokens', async () => {
      const u = await t.createUser({ profile: { name: 'Marco' } });
      // The teen's tablet has Marco selected (no PIN yet).
      const tablet = (
        await req('POST', '/auth/login', undefined, { email: u.user.email, password: u.password, device: { name: 'Tablet', platform: 'ipados' } })
      ).json<{ accessToken: string; refreshToken: string }>();
      const tabletToken = (await req('POST', '/auth/profile', tablet.accessToken, { profileId: u.profileId })).json<{ accessToken: string }>().accessToken;
      expect((await req('GET', '/catalog/browse', tabletToken)).statusCode).not.toBe(403);

      // The parent locks Marco from their own session.
      expect((await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '4321', password: u.password })).statusCode).toBe(200);

      // (b) The tablet's outstanding access token no longer passes profile routes.
      const stale = await req('GET', '/catalog/browse', tabletToken);
      expect(stale.statusCode).toBe(403);
      expect(stale.json().error.code).toBe('profile_required');
      // …nor counts as an unrestricted session for account changes.
      expect((await req('POST', '/profiles', tabletToken, { name: 'Escape hatch' })).statusCode).toBe(403);
      // (a) Its next refresh carries no profile: back to "Who's watching?", where Marco needs the PIN.
      const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: tablet.refreshToken });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json<{ profileId: string | null }>().profileId).toBeNull();
      const again = await req('POST', '/auth/profile', refreshed.json<{ accessToken: string }>().accessToken, { profileId: u.profileId });
      expect(again.json().error.code).toBe('profile_pin_required');

      // (c) The parent's own session keeps Marco.
      expect((await req('GET', '/catalog/browse', u.token)).statusCode).not.toBe(403);
      const [own] = await t.db.select().from(sessions).where(eq(sessions.id, u.sessionId));
      expect(own!.profileId).toBe(u.profileId);
    });

    it('removing a PIN clears no selection', async () => {
      const u = await t.createUser();
      const tablet = (
        await req('POST', '/auth/login', undefined, { email: u.user.email, password: u.password, device: { name: 'Tablet', platform: 'ipados' } })
      ).json<{ accessToken: string; refreshToken: string }>();
      await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '1234', password: u.password });
      const selected = await req('POST', '/auth/profile', tablet.accessToken, { profileId: u.profileId, pin: '1234' });
      expect(selected.statusCode).toBe(200);
      expect((await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: null, password: u.password })).statusCode).toBe(200);
      const refreshed = await req('POST', '/auth/refresh', undefined, { refreshToken: tablet.refreshToken });
      expect(refreshed.json<{ profileId: string | null }>().profileId).toBe(u.profileId);
    });
  });

  describe('PIN', () => {
    it('sets and removes a 4-digit PIN with the account password', async () => {
      const u = await t.createUser();
      const wrong = await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '1234', password: 'not my password' });
      expect(wrong.statusCode).toBe(403);
      expect(wrong.json().error.code).toBe('invalid_credentials');
      expect((await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '12a4', password: u.password })).statusCode).toBe(400);
      expect((await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '12345', password: u.password })).statusCode).toBe(400);

      const set = await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: '1234', password: u.password });
      expect(set.json()).toEqual({ ok: true });
      const [row] = await t.db.select().from(profiles).where(eq(profiles.id, u.profileId));
      expect(row!.pinHash).not.toBe('1234');
      expect(await verifyPassword(row!.pinHash!, '1234')).toBe(true);
      const listed = (await req('GET', '/profiles', u.token)).json<Profile[]>();
      expect(listed[0]!.hasPin).toBe(true);

      const removed = await req('PUT', `/profiles/${u.profileId}/pin`, u.token, { pin: null, password: u.password });
      expect(removed.statusCode).toBe(200);
      expect((await req('GET', '/profiles', u.token)).json<Profile[]>()[0]!.hasPin).toBe(false);
      const actions = (await t.db.select().from(auditLog)).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['profile.pin_set', 'profile.pin_removed']));
    });

    it("cannot lock another account's profile", async () => {
      const alice = await t.createUser();
      const bob = await t.createUser();
      const res = await req('PUT', `/profiles/${bob.profileId}/pin`, alice.token, { pin: '0000', password: alice.password });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('delete', () => {
    it('deletes a profile but never the last one', async () => {
      const u = await t.createUser();
      const second = (await req('POST', '/profiles', u.token, { name: 'Second' })).json<Profile>();
      // Session that has the profile selected falls back to "no profile".
      await t.db.update(sessions).set({ profileId: second.id }).where(eq(sessions.id, u.sessionId));
      expect((await req('DELETE', `/profiles/${second.id}`, u.token)).json()).toEqual({ ok: true });
      const [session] = await t.db.select().from(sessions).where(eq(sessions.id, u.sessionId));
      expect(session!.profileId).toBeNull();

      const last = await req('DELETE', `/profiles/${u.profileId}`, u.token);
      expect(last.statusCode).toBe(409);
      expect(await t.db.select().from(profiles).where(eq(profiles.userId, u.user.id))).toHaveLength(1);
    });

    it('stops streams playing on a profile before deleting it', async () => {
      const u = await t.createUser();
      const second = (await req('POST', '/profiles', u.token, { name: 'Watcher' })).json<Profile>();
      const [lib] = await t.db
        .insert(libraries)
        .values({ name: 'Movies', type: 'movies', paths: ['/media/movies'], metadataProvider: 'tmdb' })
        .returning();
      const [title] = await t.db.insert(titles).values({ libraryId: lib!.id, type: 'movie', title: 'T', sortTitle: 't' }).returning();
      const [file] = await t.db
        .insert(mediaFiles)
        .values({ libraryId: lib!.id, titleId: title!.id, path: '/media/movies/t.mkv', sizeBytes: 1, mtimeMs: 1 })
        .returning();
      const base = { userId: u.user.id, deviceId: u.deviceId, mediaFileId: file!.id, titleId: title!.id, method: 'transcode' as const };
      const [playing] = await t.db.insert(playbackSessions).values({ ...base, profileId: second.id }).returning();
      await t.db.insert(playbackSessions).values({ ...base, profileId: u.profileId });

      const stopped: string[] = [];
      const original = t.app.services.playback.stopSession;
      t.app.services.playback.stopSession = async (id) => {
        stopped.push(id);
      };
      try {
        expect((await req('DELETE', `/profiles/${second.id}`, u.token)).statusCode).toBe(200);
        expect(stopped).toEqual([playing!.id]);
      } finally {
        t.app.services.playback.stopSession = original;
      }
    });

    it("cannot delete another account's profile", async () => {
      const alice = await t.createUser();
      const bob = await t.createUser();
      await req('POST', '/profiles', bob.token, { name: 'Spare' });
      expect((await req('DELETE', `/profiles/${bob.profileId}`, alice.token)).statusCode).toBe(404);
      expect(await t.db.select().from(profiles).where(eq(profiles.userId, bob.user.id))).toHaveLength(2);
    });
  });

  describe('avatars', () => {
    it('lists at least 24 built-in avatars publicly', async () => {
      const res = await req('GET', '/profiles/avatars');
      expect(res.statusCode).toBe(200);
      const { avatars } = res.json<AvatarList>();
      expect(avatars.length).toBeGreaterThanOrEqual(24);
      expect(new Set(avatars.map((a) => a.key)).size).toBe(avatars.length);
      expect(new Set(avatars.map((a) => a.category))).toEqual(new Set(['clouds', 'creatures', 'space', 'bots', 'kids']));
      expect(avatars[0]).toEqual({
        key: 'avatar-01',
        url: '/api/v1/profiles/avatars/avatar-01.svg',
        category: 'clouds',
        label: 'Cheerful cloud',
      });
    });

    it('serves every avatar as cacheable, script-free SVG', async () => {
      const { avatars } = (await req('GET', '/profiles/avatars')).json<AvatarList>();
      for (const a of avatars) {
        const res = await t.app.inject({ method: 'GET', url: a.url });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
        expect(res.headers['cache-control']).toMatch(/max-age=\d{6,}/);
        expect(res.body.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
        expect(res.body).not.toMatch(/<script|on\w+=|href="http/i);
      }
      const first = await t.app.inject({ method: 'GET', url: avatars[0]!.url });
      const cached = await t.app.inject({
        method: 'GET',
        url: avatars[0]!.url,
        headers: { 'if-none-match': String(first.headers.etag) },
      });
      expect(cached.statusCode).toBe(304);
      const listed = await t.app.inject({
        method: 'GET',
        url: avatars[0]!.url,
        headers: { 'if-none-match': `"other", W/${String(first.headers.etag)}` },
      });
      expect(listed.statusCode).toBe(304);
      const stale = await t.app.inject({ method: 'GET', url: avatars[0]!.url, headers: { 'if-none-match': '"stale"' } });
      expect(stale.statusCode).toBe(200);
      expect((await req('GET', '/profiles/avatars/avatar-99.svg')).statusCode).toBe(404);
      expect((await req('GET', '/profiles/avatars/..%2Fsecret.svg')).statusCode).toBe(400);
    });
  });
});
