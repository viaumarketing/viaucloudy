import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Genre, HistoryPage, HomeResponse, TitleCardPage, TitleDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { myList, titleRatings, titles, watchProgress } from '../../db/schema';
import {
  addProfile,
  daysAgo,
  requester,
  seedHistory,
  seedLibrary,
  seedMovie,
  seedProgress,
  seedShow,
} from './catalog.fixtures';

describe('catalog activity, browse & visibility', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const titlesOf = (page: { items: Array<{ title: string }> }) => page.items.map((i) => i.title);
  const get = async <T>(url: string, token: string): Promise<T> => {
    const res = await req('GET', url, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<T>();
  };

  describe('My List', () => {
    it('adds idempotently, lists most recent first with cursors and removes', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const [a, b, c] = await Promise.all(['Alpha', 'Bravo', 'Charlie'].map((title) => seedMovie(t, movies, { title })));
      for (const m of [a!, b!, c!, a!]) expect((await req('PUT', `/my-list/${m.id}`, u.token)).json()).toEqual({ ok: true });
      expect(await t.db.select().from(myList).where(eq(myList.profileId, u.profileId))).toHaveLength(3);

      const first = await get<TitleCardPage>('/my-list?limit=2', u.token);
      expect(titlesOf(first)).toEqual(['Charlie', 'Bravo']);
      expect(first.items[0]!.userState).toMatchObject({ inMyList: true });
      const second = await get<TitleCardPage>(`/my-list?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`, u.token);
      expect(titlesOf(second)).toEqual(['Alpha']); // re-adding kept its original position
      expect(second.nextCursor).toBeNull();

      expect((await req('DELETE', `/my-list/${b!.id}`, u.token)).json()).toEqual({ ok: true });
      expect((await req('DELETE', `/my-list/${b!.id}`, u.token)).statusCode).toBe(200);
      expect(titlesOf(await get<TitleCardPage>('/my-list', u.token))).toEqual(['Charlie', 'Alpha']);
      expect((await get<TitleDetail>(`/titles/${b!.id}`, u.token)).userState.inMyList).toBe(false);
    });

    it('refuses titles the profile may not see and validates ids', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const mature = await seedMovie(t, movies, { title: 'Mature', maturityLevel: 18 });
      expect((await req('PUT', `/my-list/${mature.id}`, kid.token)).statusCode).toBe(404);
      expect((await req('PUT', '/my-list/00000000-0000-4000-8000-000000000000', kid.token)).statusCode).toBe(404);
      expect((await req('PUT', '/my-list/nope', kid.token)).statusCode).toBe(400);
      expect((await req('GET', '/my-list?cursor=%%%', kid.token)).statusCode).toBe(400);
    });

    it('hides list entries whose title became invisible', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const m = await seedMovie(t, movies, { title: 'Soon Hidden' });
      await req('PUT', `/my-list/${m.id}`, u.token);
      await t.db.update(titles).set({ isHidden: true }).where(eq(titles.id, m.id));
      expect((await get<TitleCardPage>('/my-list', u.token)).items).toEqual([]);
    });
  });

  describe('ratings', () => {
    it('sets, changes and clears a rating', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const m = await seedMovie(t, movies, { title: 'Rated' });
      expect((await req('PUT', `/titles/${m.id}/rating`, u.token, { rating: 'up' })).json()).toEqual({ ok: true });
      expect((await get<TitleDetail>(`/titles/${m.id}`, u.token)).userState.rating).toBe('up');
      await req('PUT', `/titles/${m.id}/rating`, u.token, { rating: 'love' });
      expect((await get<TitleDetail>(`/titles/${m.id}`, u.token)).userState.rating).toBe('love');
      expect(await t.db.select().from(titleRatings)).toHaveLength(1);
      await req('PUT', `/titles/${m.id}/rating`, u.token, { rating: null });
      expect((await get<TitleDetail>(`/titles/${m.id}`, u.token)).userState.rating).toBeNull();
      expect(await t.db.select().from(titleRatings)).toHaveLength(0);

      expect((await req('PUT', `/titles/${m.id}/rating`, u.token, { rating: 'meh' })).statusCode).toBe(400);
      expect((await req('PUT', `/titles/${m.id}/rating`, u.token, {})).statusCode).toBe(400);
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const mature = await seedMovie(t, movies, { title: 'Mature', maturityLevel: 18 });
      expect((await req('PUT', `/titles/${mature.id}/rating`, kid.token, { rating: 'up' })).statusCode).toBe(404);
    });
  });

  describe('Continue Watching hide', () => {
    it('hides every progress row of the title for this profile only, keeping activity order', async () => {
      const u = await t.createUser();
      const second = await addProfile(t, u);
      const shows = await seedLibrary(t, { type: 'shows' });
      const s = await seedShow(t, shows, { title: 'Show', seasons: [{ number: 1, episodes: 3 }] });
      const older = daysAgo(2);
      const newer = daysAgo(1);
      await seedProgress(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(1, 1).id, positionMs: 1, completed: true, updatedAt: older });
      await seedProgress(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(1, 2).id, positionMs: 500, updatedAt: newer });
      await seedProgress(t, { profileId: second.profileId, titleId: s.show.id, episodeId: s.ep(1, 1).id, positionMs: 500 });

      expect((await req('DELETE', `/continue-watching/${s.show.id}`, u.token)).json()).toEqual({ ok: true });
      const rows = await t.db.select().from(watchProgress).where(eq(watchProgress.titleId, s.show.id));
      const mine = rows.filter((r) => r.profileId === u.profileId);
      expect(mine.every((r) => r.hiddenFromContinue)).toBe(true);
      expect(mine.map((r) => r.updatedAt.getTime()).sort()).toEqual([older.getTime(), newer.getTime()]);
      expect(rows.find((r) => r.profileId === second.profileId)!.hiddenFromContinue).toBe(false);

      const homeMine = await get<HomeResponse>('/catalog/home', u.token);
      expect(homeMine.rows.find((r) => r.id === 'continue')).toBeUndefined();
      const homeTheirs = await get<HomeResponse>('/catalog/home', second.token);
      expect(homeTheirs.rows[0]!.id).toBe('continue');
      // Idempotent and harmless for unknown titles.
      expect((await req('DELETE', `/continue-watching/${s.show.id}`, u.token)).statusCode).toBe(200);
      expect((await req('DELETE', '/continue-watching/00000000-0000-4000-8000-000000000000', u.token)).statusCode).toBe(200);
    });
  });

  describe('history', () => {
    it('pages through the profile history with labels and artwork', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      const movie = await seedMovie(t, movies, { title: 'Movie' });
      const mature = await seedMovie(t, movies, { title: 'Later Hidden' });
      const s = await seedShow(t, shows, { title: 'Show', seasons: [{ number: 2, episodes: 3 }] });
      await seedHistory(t, { profileId: u.profileId, titleId: movie.id, watchedAt: daysAgo(3) });
      await seedHistory(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(2, 1).id, watchedAt: daysAgo(2) });
      await seedHistory(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(2, 2).id, watchedAt: daysAgo(1) });
      await seedHistory(t, { profileId: u.profileId, titleId: mature.id, watchedAt: daysAgo(0.5) });
      await t.db.update(titles).set({ isHidden: true }).where(eq(titles.id, mature.id));
      const stranger = await t.createUser();
      await seedHistory(t, { profileId: stranger.profileId, titleId: movie.id });

      const first = await get<HistoryPage>('/history?limit=2', u.token);
      expect(first.items).toEqual([
        {
          id: expect.any(String),
          titleId: s.show.id,
          type: 'show',
          episodeId: s.ep(2, 2).id,
          title: 'Show',
          episodeLabel: 'S2:E2 · Episode 2.2',
          watchedAt: expect.any(String),
          images: { poster: s.show.posterKey, backdrop: s.show.backdropKey, thumb: s.show.thumbKey, logo: null },
          still: 'still-2-2',
        },
        expect.objectContaining({ episodeId: s.ep(2, 1).id, episodeLabel: 'S2:E1 · Episode 2.1' }),
      ]);
      const second = await get<HistoryPage>(`/history?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`, u.token);
      expect(second.items).toEqual([expect.objectContaining({ titleId: movie.id, episodeId: null, episodeLabel: null, still: null })]);
      expect(second.nextCursor).toBeNull();
      expect((await get<HistoryPage>('/history', stranger.token)).items).toHaveLength(1);
    });
  });

  describe('profile isolation (IDOR)', () => {
    it('never leaks another profile’s list, ratings, progress or history', async () => {
      const owner = await t.createUser();
      const sibling = await addProfile(t, owner);
      const stranger = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const m = await seedMovie(t, movies, { title: 'Private', genres: ['Drama'] });
      await req('PUT', `/my-list/${m.id}`, owner.token);
      await req('PUT', `/titles/${m.id}/rating`, owner.token, { rating: 'love' });
      await seedProgress(t, { profileId: owner.profileId, titleId: m.id, positionMs: 1000 });
      await seedHistory(t, { profileId: owner.profileId, titleId: m.id });

      for (const token of [sibling.token, stranger.token]) {
        expect((await get<TitleCardPage>('/my-list', token)).items).toEqual([]);
        expect((await get<HistoryPage>('/history', token)).items).toEqual([]);
        expect((await get<TitleDetail>(`/titles/${m.id}`, token)).userState).toEqual({ inMyList: false, rating: null, progress: null });
        const h = await get<HomeResponse>('/catalog/home', token);
        expect(h.rows.map((r) => r.id)).not.toContain('continue');
        expect(h.rows.map((r) => r.id)).not.toContain('mylist');
        expect((await get<TitleDetail>(`/titles/${m.id}`, token)).playTarget!.label).toBe('Play');
      }
      // Deleting from "my" list never touches someone else's rows.
      await req('DELETE', `/my-list/${m.id}`, stranger.token);
      await req('PUT', `/titles/${m.id}/rating`, stranger.token, { rating: null });
      await req('DELETE', `/continue-watching/${m.id}`, stranger.token);
      expect((await get<TitleDetail>(`/titles/${m.id}`, owner.token)).userState).toMatchObject({ inMyList: true, rating: 'love' });
      expect((await get<HomeResponse>('/catalog/home', owner.token)).rows[0]!.id).toBe('continue');

      // A token naming a profile of another account is rejected outright.
      const forged = await t.app.services.tokens.signAccess({
        sub: stranger.user.id,
        role: 'user',
        sid: stranger.sessionId,
        did: stranger.deviceId,
        pid: owner.profileId,
      });
      const res = await req('GET', '/my-list', forged);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('profile_required');
    });
  });

  describe('browse', () => {
    it('pages every sort in a stable order, even when titles are added mid-way', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const names = ['The Zebra', 'apple', 'Mango', 'banana', 'Cherry', 'kiwi', 'Lemon', 'An Orange', 'Peach', 'grape', 'Fig', 'Date'];
      for (const [i, title] of names.entries()) {
        await seedMovie(t, movies, {
          title,
          year: 2000 + (i % 4),
          popularity: (i * 7) % 5,
          addedAt: new Date(Date.UTC(2024, 0, 1 + (i % 3))),
        });
      }
      const collect = async (sort: string, inject?: () => Promise<void>) => {
        const out: string[] = [];
        let cursor: string | null = null;
        let pages = 0;
        do {
          const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
          const page: TitleCardPage = await get<TitleCardPage>(`/catalog/browse?sort=${sort}&limit=5${qs}`, u.token);
          out.push(...titlesOf(page));
          cursor = page.nextCursor;
          if (++pages === 1 && inject) await inject();
        } while (cursor);
        return out;
      };

      const byTitle = await collect('title');
      expect(byTitle).toEqual(['apple', 'banana', 'Cherry', 'Date', 'Fig', 'grape', 'kiwi', 'Lemon', 'Mango', 'An Orange', 'Peach', 'The Zebra']);
      for (const sort of ['added', 'year', 'popularity']) {
        const all = await collect(sort);
        expect(all).toHaveLength(names.length);
        expect(new Set(all).size).toBe(names.length);
        const oneShot = titlesOf(await get<TitleCardPage>(`/catalog/browse?sort=${sort}&limit=100`, u.token));
        expect(all).toEqual(oneShot);
      }
      const byYear = titlesOf(await get<TitleCardPage>('/catalog/browse?sort=year&limit=100', u.token));
      expect(byYear.slice(0, 3)).toEqual(['banana', 'Date', 'An Orange']); // 2003, then A→Z by sort title ("An" ignored)

      // A title inserted before the cursor position does not shift later pages (no duplicates, no gaps).
      const withInsert = await collect('title', async () => {
        await seedMovie(t, movies, { title: 'Aardvark' });
      });
      expect(withInsert).toEqual(byTitle);
    });

    it('filters by type and genre and validates parameters', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'Funny Movie', genres: ['Comedy'] });
      await seedMovie(t, movies, { title: 'Sad Movie', genres: ['Drama'] });
      await seedShow(t, shows, { title: 'Funny Show', genres: ['Comedy'], seasons: [{ number: 1, episodes: 1 }] });

      expect(titlesOf(await get<TitleCardPage>('/catalog/browse?genre=comedy&sort=title', u.token))).toEqual(['Funny Movie', 'Funny Show']);
      expect(titlesOf(await get<TitleCardPage>('/catalog/browse?type=shows', u.token))).toEqual(['Funny Show']);
      expect(titlesOf(await get<TitleCardPage>('/catalog/browse?type=movies&genre=comedy', u.token))).toEqual(['Funny Movie']);
      expect((await req('GET', '/catalog/browse?genre=unknown-genre', u.token)).statusCode).toBe(404);
      expect((await req('GET', '/catalog/browse?genre=Not A Slug', u.token)).statusCode).toBe(400);
      expect((await req('GET', '/catalog/browse?sort=random', u.token)).statusCode).toBe(400);
      expect((await req('GET', '/catalog/browse?limit=1000', u.token)).statusCode).toBe(400);

      const page = await get<TitleCardPage>('/catalog/browse?sort=title&limit=1', u.token);
      expect((await req('GET', `/catalog/browse?sort=added&limit=1&cursor=${encodeURIComponent(page.nextCursor!)}`, u.token)).statusCode).toBe(400);
      expect((await req('GET', `/catalog/browse?sort=title&type=shows&cursor=${encodeURIComponent(page.nextCursor!)}`, u.token)).statusCode).toBe(400);
      const forged = Buffer.from(JSON.stringify({ s: 'browse:title:all:', k: ['x', 'not-a-uuid'] })).toString('base64url');
      expect((await req('GET', `/catalog/browse?sort=title&cursor=${forged}`, u.token)).statusCode).toBe(400);
      const forgedTime = Buffer.from(JSON.stringify({ s: 'browse:added:all:', k: ['yesterday', '00000000-0000-4000-8000-000000000000'] })).toString('base64url');
      expect((await req('GET', `/catalog/browse?sort=added&cursor=${forgedTime}`, u.token)).statusCode).toBe(400);
      // Well-shaped but out-of-range values must be a 400 too, never a Postgres cast error (500).
      const id0 = '00000000-0000-4000-8000-000000000000';
      for (const [sort, k] of [
        ['added', ['2024-02-30 10:00:00+00', id0]],
        ['added', ['0000-01-01 00:00:00+00', id0]],
        ['popularity', ['1e999', id0]],
        ['year', ['2147483648', 'x', id0]],
      ] as const) {
        const cursor = Buffer.from(JSON.stringify({ s: `browse:${sort}:all:`, k })).toString('base64url');
        const res = await req('GET', `/catalog/browse?sort=${sort}&cursor=${cursor}`, u.token);
        expect(res.statusCode, `${sort} ${k[0]}`).toBe(400);
        expect(res.json().error.code).toBe('validation_failed');
      }
    });
  });

  describe('genres', () => {
    it('lists only genres with visible titles, A→Z, per type', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const adult = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'Toon', genres: ['Animation', 'Family'], maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Slasher', genres: ['Horror'], maturityLevel: 18 });
      await seedMovie(t, movies, { title: 'Ghost', genres: ['Mystery'], maturityLevel: 0, playable: false });
      await seedShow(t, shows, { title: 'Cartoon Show', genres: ['Kids'], maturityLevel: 0, seasons: [{ number: 1, episodes: 1 }] });

      const names = (list: Genre[]) => list.map((g) => g.name);
      expect(names(await get<Genre[]>('/catalog/genres', adult.token))).toEqual(['Animation', 'Family', 'Horror', 'Kids']);
      expect(names(await get<Genre[]>('/catalog/genres', kid.token))).toEqual(['Animation', 'Family', 'Kids']);
      expect(names(await get<Genre[]>('/catalog/genres?type=shows', adult.token))).toEqual(['Kids']);
      expect((await get<Genre[]>('/catalog/genres', adult.token))[0]).toEqual({ id: expect.any(String), name: 'Animation', slug: 'animation' });
    });
  });

  describe('visibility rules', () => {
    let adult: TestUser;
    let kid: TestUser;

    it('applies maturity, hidden, playable-media and library rules on every listing', async () => {
      adult = await t.createUser();
      kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const disabled = await seedLibrary(t, { type: 'movies', isEnabled: false });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'Kids Movie', genres: ['Family'], maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Adult Movie', genres: ['Family'], maturityLevel: 18, popularity: 500 });
      await seedMovie(t, movies, { title: 'Hidden Movie', genres: ['Family'], maturityLevel: 0, isHidden: true });
      await seedMovie(t, movies, { title: 'No Files', genres: ['Family'], maturityLevel: 0, playable: false });
      await seedMovie(t, movies, { title: 'Missing File', genres: ['Family'], maturityLevel: 0, file: { missing: true } });
      await seedMovie(t, disabled, { title: 'Disabled Library', genres: ['Family'], maturityLevel: 0 });
      await seedShow(t, shows, { title: 'Show Without Files', genres: ['Family'], maturityLevel: 0, seasons: [{ number: 1, episodes: 2, withoutFiles: [1, 2] }] });
      await seedShow(t, shows, { title: 'Kids Show', genres: ['Family'], maturityLevel: 7, seasons: [{ number: 1, episodes: 2, withoutFiles: [1] }] });

      const everywhere = async (user: TestUser) => {
        const h = await get<HomeResponse>('/catalog/home', user.token);
        const browse = await get<TitleCardPage>('/catalog/browse?limit=100', user.token);
        const genre = await get<TitleCardPage>('/catalog/rows/genre:family?limit=50', user.token);
        return new Set([...h.rows.flatMap((r) => r.items.map((i) => i.title)), ...(h.billboard ? [h.billboard.title] : []), ...titlesOf(browse), ...titlesOf(genre)]);
      };
      expect([...(await everywhere(adult))].sort()).toEqual(['Adult Movie', 'Kids Movie', 'Kids Show']);
      expect([...(await everywhere(kid))].sort()).toEqual(['Kids Movie', 'Kids Show']);
    });
  });
});
