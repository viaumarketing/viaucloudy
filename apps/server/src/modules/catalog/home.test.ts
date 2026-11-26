import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { HomeResponse, NewAndPopularResponse, Row, RowPage } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import {
  addProfile,
  daysAgo,
  daysFromNow,
  isoDate,
  requester,
  seedCollection,
  seedHistory,
  seedLibrary,
  seedMovie,
  seedProgress,
  seedShow,
} from './catalog.fixtures';

describe('catalog home & rows', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const home = async (token: string, type = 'all') => {
    const res = await req('GET', `/catalog/home?type=${type}`, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<HomeResponse>();
  };
  const rowOf = (h: HomeResponse, id: string) => h.rows.find((r) => r.id === id);
  const titlesOf = (row: Row | RowPage | undefined) => row?.items.map((i) => i.title) ?? [];

  describe('access', () => {
    it('requires a token, a selected profile and an active subscription', async () => {
      expect((await req('GET', '/catalog/home')).statusCode).toBe(401);
      const u = await t.createUser();
      const noProfile = await req('GET', '/catalog/home', u.accountToken);
      expect(noProfile.statusCode).toBe(403);
      expect(noProfile.json().error.code).toBe('profile_required');
      const unpaid = await t.createUser({ plan: null });
      const res = await req('GET', '/catalog/home', unpaid.token);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('subscription_required');
      // Staff are always entitled.
      const owner = await t.createUser({ role: 'owner', plan: null });
      expect((await req('GET', '/catalog/home', owner.token)).statusCode).toBe(200);
    });

    it('validates the type filter', async () => {
      const u = await t.createUser();
      expect((await req('GET', '/catalog/home?type=cartoons', u.token)).statusCode).toBe(400);
    });

    it('returns an empty home for an empty server', async () => {
      const u = await t.createUser();
      expect(await home(u.token)).toEqual({ billboard: null, rows: [] });
    });
  });

  describe('row set', () => {
    it('builds every row type in order with ids that resolve through /catalog/rows', async () => {
      const u = await t.createUser();
      const other = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });

      const watched = await seedMovie(t, movies, { title: 'Watched SciFi', genres: ['Science Fiction'], popularity: 5, addedAt: daysAgo(100) });
      const recommended = await seedMovie(t, movies, { title: 'Unseen SciFi', genres: ['Science Fiction', 'Action'], popularity: 7, addedAt: daysAgo(100) });
      const inProgress = await seedMovie(t, movies, { title: 'Half Watched', genres: ['Drama'], popularity: 3, addedAt: daysAgo(100) });
      const popular = await seedMovie(t, movies, { title: 'Blockbuster', genres: ['Action'], popularity: 99, addedAt: daysAgo(100) });
      const fresh = await seedMovie(t, movies, { title: 'Brand New', genres: ['Comedy'], popularity: 1, addedAt: daysAgo(2) });
      const { show: returning } = await seedShow(t, shows, {
        title: 'Returning Show',
        genres: ['Drama'],
        addedAt: daysAgo(200),
        lastMediaAddedAt: daysAgo(3),
        seasons: [{ number: 1, episodes: 2 }],
      });
      const collection = await seedCollection(t, { name: 'Staff Picks', titleIds: [popular.id, fresh.id] });
      await seedCollection(t, { name: 'Not on home', showOnHome: false, titleIds: [popular.id] });

      await seedHistory(t, { profileId: u.profileId, titleId: watched.id, watchedAt: daysAgo(1) });
      await seedProgress(t, { profileId: u.profileId, titleId: inProgress.id, positionMs: 600_000, durationMs: 6_000_000, updatedAt: daysAgo(2) });
      await seedHistory(t, { profileId: other.profileId, titleId: fresh.id });
      await seedHistory(t, { profileId: (await t.createUser()).profileId, titleId: fresh.id });
      expect((await req('PUT', `/my-list/${returning.id}`, u.token)).statusCode).toBe(200);

      const h = await home(u.token);
      const ids = h.rows.map((r) => r.id);
      expect(ids.slice(0, 7)).toEqual(['continue', 'top10', 'mylist', 'new', 'new-episodes', `because:${watched.id}`, 'trending']);
      expect(ids[7]).toBe(`collection:${collection.id}`);
      expect(ids.slice(8).every((id) => id.startsWith('genre:'))).toBe(true);
      expect(ids).not.toContain(expect.stringContaining('Not on home'));

      expect(rowOf(h, 'continue')).toMatchObject({ kind: 'continue_watching', title: expect.stringMatching(/^Continue Watching for /) });
      expect(titlesOf(rowOf(h, 'continue'))).toEqual(['Half Watched']);
      const top10 = rowOf(h, 'top10')!;
      expect(top10.kind).toBe('top10');
      expect(top10.items[0]).toMatchObject({ title: 'Brand New', rank: 1 }); // two viewers this week
      expect(top10.items[1]).toMatchObject({ title: 'Watched SciFi', rank: 2 }); // one viewer
      expect(top10.items.map((i) => i.rank)).toEqual(top10.items.map((_, i) => i + 1));
      expect(top10.items[2]!.title).toBe('Blockbuster'); // popularity fallback
      expect(rowOf(h, 'mylist')).toMatchObject({ kind: 'my_list', title: 'My List' });
      expect(titlesOf(rowOf(h, 'mylist'))).toEqual(['Returning Show']);
      expect(titlesOf(rowOf(h, 'new'))).toEqual(['Brand New']);
      expect(rowOf(h, 'new-episodes')).toMatchObject({ kind: 'new_episodes' });
      expect(titlesOf(rowOf(h, 'new-episodes'))).toEqual(['Returning Show']);
      expect(rowOf(h, 'new-episodes')!.items[0]!.badge).toBe('New Episodes');
      const because = rowOf(h, `because:${watched.id}`)!;
      expect(because).toMatchObject({ kind: 'because_you_watched', title: 'Because you watched Watched SciFi' });
      expect(because.items.map((i) => i.id)).toEqual([recommended.id]);
      expect(titlesOf(rowOf(h, 'trending'))[0]).toBe('Blockbuster');
      expect(rowOf(h, `collection:${collection.id}`)).toMatchObject({ kind: 'collection', title: 'Staff Picks' });
      expect(titlesOf(rowOf(h, `collection:${collection.id}`))).toEqual(['Blockbuster', 'Brand New']);
      const genreRow = rowOf(h, 'genre:action')!;
      expect(genreRow).toMatchObject({ kind: 'genre', title: 'Action' });
      expect(titlesOf(genreRow)).toEqual(['Blockbuster', 'Unseen SciFi']);

      // Cards carry per-profile state and badges.
      const card = rowOf(h, 'mylist')!.items[0]!;
      expect(card).toMatchObject({ type: 'show', seasonCount: 1, runtimeMinutes: null, userState: { inMyList: true, rating: null, progress: null } });
      const halfWatched = rowOf(h, 'continue')!.items[0]!;
      expect(halfWatched.userState?.progress).toBeCloseTo(0.1);
      expect(halfWatched).toMatchObject({ runtimeMinutes: 120, seasonCount: null, badge: null });
      expect(rowOf(h, 'new')!.items[0]!.badge).toBe('Recently Added');

      // Every row id is resolvable.
      for (const row of h.rows) {
        const res = await req('GET', `/catalog/rows/${encodeURIComponent(row.id)}`, u.token);
        expect(res.statusCode, row.id).toBe(200);
        const page = res.json<RowPage>();
        expect(page).toMatchObject({ id: row.id, title: row.title, kind: row.kind });
        expect(titlesOf(page)).toEqual(titlesOf(row));
      }
    });

    it('omits empty rows and rows of other profiles', async () => {
      const u = await t.createUser();
      const second = await addProfile(t, u);
      const movies = await seedLibrary(t, { type: 'movies' });
      const m = await seedMovie(t, movies, { title: 'Solo', genres: ['Drama'], addedAt: daysAgo(100) });
      await seedProgress(t, { profileId: second.profileId, titleId: m.id, positionMs: 1000 });
      await seedHistory(t, { profileId: second.profileId, titleId: m.id, watchedAt: daysAgo(30) });
      await req('PUT', `/my-list/${m.id}`, second.token);

      const h = await home(u.token);
      expect(h.rows.map((r) => r.id)).toEqual(['top10', 'trending', 'genre:drama']);
      expect(h.rows[0]!.items[0]!.userState).toEqual({ inMyList: false, rating: null, progress: null });
      const theirs = await home(second.token);
      expect(theirs.rows.map((r) => r.id)).toEqual(['continue', 'top10', 'mylist', 'trending', 'genre:drama']);
    });

    it('filters every row by type and suffixes row ids', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'A Movie', genres: ['Drama'] });
      await seedShow(t, shows, { title: 'A Show', genres: ['Drama'], seasons: [{ number: 1, episodes: 1 }] });

      const onlyMovies = await home(u.token, 'movies');
      expect(onlyMovies.rows.map((r) => r.id)).toEqual(['top10@movies', 'new@movies', 'trending@movies', 'genre:drama@movies']);
      expect(onlyMovies.rows.flatMap((r) => r.items).every((i) => i.type === 'movie')).toBe(true);
      expect(onlyMovies.rows.find((r) => r.id === 'genre:drama@movies')!.title).toBe('Drama Movies');
      expect(onlyMovies.rows[0]!.title).toBe('Top 10 Movies Today');
      expect(onlyMovies.billboard?.type).toBe('movie');

      const onlyShows = await home(u.token, 'shows');
      expect(onlyShows.rows.flatMap((r) => r.items).every((i) => i.type === 'show')).toBe(true);
      const page = (await req('GET', '/catalog/rows/genre:drama@shows', u.token)).json<RowPage>();
      expect(titlesOf(page)).toEqual(['A Show']);
      expect(page.title).toBe('Drama Shows');
    });

    it('gives kids profiles kid genres first and never shows mature titles', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7, name: 'Kiddo' } });
      const movies = await seedLibrary(t, { type: 'movies' });
      for (let i = 0; i < 5; i++) await seedMovie(t, movies, { title: `Action ${i}`, genres: ['Action'], maturityLevel: 7 });
      await seedMovie(t, movies, { title: 'Toon', genres: ['Animation'], maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Picnic', genres: ['Family'], maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Grim', genres: ['Animation', 'Horror'], maturityLevel: 18, popularity: 1000 });
      await seedMovie(t, movies, { title: 'Teen Drama', genres: ['Family'], maturityLevel: 13, popularity: 1000 });

      const h = await home(kid.token);
      const ids = h.rows.map((r) => r.id);
      expect(ids.indexOf('genre:animation')).toBeLessThan(ids.indexOf('top10'));
      expect(ids.indexOf('genre:family')).toBeLessThan(ids.indexOf('top10'));
      expect(ids.indexOf('genre:action')).toBeGreaterThan(ids.indexOf('trending'));
      expect(ids).not.toContain('genre:horror');
      const all = [...h.rows.flatMap((r) => r.items), ...(h.billboard ? [h.billboard] : [])];
      expect(all.every((i) => i.maturityLevel <= 7)).toBe(true);
      expect(all.map((i) => i.title)).not.toContain('Grim');
      expect(all.map((i) => i.title)).not.toContain('Teen Drama');
    });
  });

  describe('billboard', () => {
    it('is stable for a profile, needs a backdrop and carries a play target', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      for (let i = 0; i < 6; i++) {
        await seedMovie(t, movies, { title: `Hero ${i}`, popularity: 50 + i, tagline: `Tagline ${i}`, trailerYoutubeKey: 'dQw4w9WgXcQ' });
      }
      await seedMovie(t, movies, { title: 'No Backdrop', backdrop: false, popularity: 10_000 });

      const first = await home(u.token);
      const second = await home(u.token);
      expect(first.billboard).not.toBeNull();
      expect(second.billboard!.id).toBe(first.billboard!.id);
      expect(first.billboard!.title).toMatch(/^Hero \d$/);
      expect(first.billboard).toMatchObject({
        overview: expect.stringContaining('overview'),
        tagline: expect.stringMatching(/^Tagline/),
        trailerYoutubeKey: 'dQw4w9WgXcQ',
        playTarget: { titleId: first.billboard!.id, episodeId: null, positionMs: 0, label: 'Play' },
      });
      expect(first.billboard!.images.backdrop).not.toBeNull();
    });
  });

  describe('Continue Watching', () => {
    it('orders by recent activity and resolves the episode to continue with', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

      const movie = await seedMovie(t, movies, { title: 'Movie In Progress', file: { durationMs: 7_200_000 } });
      const done = await seedMovie(t, movies, { title: 'Movie Done' });
      const hidden = await seedMovie(t, movies, { title: 'Movie Hidden' });
      const notStarted = await seedMovie(t, movies, { title: 'Movie Zero' });
      const next = await seedShow(t, shows, { title: 'Next Up', seasons: [{ number: 1, episodes: 3 }, { number: 2, episodes: 2 }] });
      const mid = await seedShow(t, shows, { title: 'Mid Episode', seasons: [{ number: 1, episodes: 3 }] });
      const finished = await seedShow(t, shows, { title: 'Finished', seasons: [{ number: 0, episodes: 2 }, { number: 1, episodes: 2 }] });
      const gap = await seedShow(t, shows, { title: 'Gap', seasons: [{ number: 1, episodes: 3, withoutFiles: [2] }] });
      const special = await seedShow(t, shows, { title: 'Specials', seasons: [{ number: 0, episodes: 2 }, { number: 1, episodes: 1 }] });

      await seedProgress(t, { profileId: u.profileId, titleId: movie.id, positionMs: 1_800_000, durationMs: 0, updatedAt: minutesAgo(50) });
      await seedProgress(t, { profileId: u.profileId, titleId: done.id, positionMs: 5_900_000, completed: true, updatedAt: minutesAgo(5) });
      await seedProgress(t, { profileId: u.profileId, titleId: hidden.id, positionMs: 100_000, hidden: true, updatedAt: minutesAgo(5) });
      await seedProgress(t, { profileId: u.profileId, titleId: notStarted.id, positionMs: 0, updatedAt: minutesAgo(5) });
      // Next Up: an older in-progress S1E2 is superseded by the newer completed S1E3 → S2E1.
      await seedProgress(t, { profileId: u.profileId, titleId: next.show.id, episodeId: next.ep(1, 2).id, positionMs: 1000, updatedAt: minutesAgo(90) });
      await seedProgress(t, { profileId: u.profileId, titleId: next.show.id, episodeId: next.ep(1, 3).id, positionMs: 2_600_000, completed: true, updatedAt: minutesAgo(10) });
      await seedProgress(t, { profileId: u.profileId, titleId: mid.show.id, episodeId: mid.ep(1, 2).id, positionMs: 1_350_000, durationMs: 2_700_000, updatedAt: minutesAgo(20) });
      await seedProgress(t, { profileId: u.profileId, titleId: finished.show.id, episodeId: finished.ep(1, 2).id, positionMs: 2_700_000, completed: true, updatedAt: minutesAgo(1) });
      await seedProgress(t, { profileId: u.profileId, titleId: gap.show.id, episodeId: gap.ep(1, 1).id, positionMs: 2_700_000, completed: true, updatedAt: minutesAgo(30) });
      await seedProgress(t, { profileId: u.profileId, titleId: special.show.id, episodeId: special.ep(0, 1).id, positionMs: 2_700_000, completed: true, updatedAt: minutesAgo(40) });

      const row = rowOf(await home(u.token), 'continue')!;
      expect(titlesOf(row)).toEqual(['Next Up', 'Mid Episode', 'Gap', 'Specials', 'Movie In Progress']);
      const byTitle = Object.fromEntries(row.items.map((i) => [i.title, i.continue]));
      expect(byTitle['Next Up']).toEqual({
        episodeId: next.ep(2, 1).id,
        episodeLabel: 'S2:E1 · Episode 2.1',
        positionMs: 0,
        durationMs: 6_000_000,
        progress: 0,
      });
      expect(byTitle['Mid Episode']).toEqual({
        episodeId: mid.ep(1, 2).id,
        episodeLabel: 'S1:E2 · Episode 1.2',
        positionMs: 1_350_000,
        durationMs: 2_700_000,
        progress: 0.5,
      });
      expect(byTitle.Gap!.episodeId).toBe(gap.ep(1, 3).id); // S1E2 has no file
      expect(byTitle.Specials!.episodeId).toBe(special.ep(0, 2).id);
      // Movie with an unknown duration falls back to the file duration.
      expect(byTitle['Movie In Progress']).toEqual({ episodeId: null, episodeLabel: null, positionMs: 1_800_000, durationMs: 7_200_000, progress: 0.25 });
      expect(row.items.find((i) => i.title === 'Mid Episode')!.userState!.progress).toBe(0.5);
      expect(row.items.find((i) => i.title === 'Next Up')!.userState!.progress).toBe(0);

      // Hide → gone; the detail page still resumes the right episode.
      expect((await req('DELETE', `/continue-watching/${mid.show.id}`, u.token)).statusCode).toBe(200);
      expect(titlesOf(rowOf(await home(u.token), 'continue'))).not.toContain('Mid Episode');
      const detail = (await req('GET', `/titles/${mid.show.id}`, u.token)).json();
      expect(detail.playTarget).toMatchObject({ episodeId: mid.ep(1, 2).id, label: 'Resume S1:E2', positionMs: 1_350_000 });
    });

    it('paginates by offset through /catalog/rows/continue', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      for (let i = 0; i < 23; i++) {
        const m = await seedMovie(t, movies, { title: `Partial ${String(i).padStart(2, '0')}` });
        await seedProgress(t, { profileId: u.profileId, titleId: m.id, positionMs: 1000, updatedAt: new Date(Date.now() - i * 60_000) });
      }
      const row = rowOf(await home(u.token), 'continue')!;
      expect(row.items).toHaveLength(20);
      expect(row.hasMore).toBe(true);
      const page = (await req('GET', `/catalog/rows/continue?cursor=${row.nextCursor}`, u.token)).json<RowPage>();
      expect(titlesOf(page)).toEqual(['Partial 20', 'Partial 21', 'Partial 22']);
      expect(page.nextCursor).toBeNull();
    });
  });

  describe('Top 10', () => {
    it('ranks by distinct viewers in the last 7 days, then plays, then popularity', async () => {
      const u = await t.createUser();
      const viewers = await Promise.all([1, 2, 3].map(() => t.createUser()));
      const movies = await seedLibrary(t, { type: 'movies' });
      const a = await seedMovie(t, movies, { title: 'Watched By Three', popularity: 1 });
      const b = await seedMovie(t, movies, { title: 'Binged By One', popularity: 2 });
      const old = await seedMovie(t, movies, { title: 'Old Hit', popularity: 3 });
      for (let i = 0; i < 12; i++) await seedMovie(t, movies, { title: `Filler ${i}`, popularity: 10 + i });
      for (const v of viewers) await seedHistory(t, { profileId: v.profileId, titleId: a.id, watchedAt: daysAgo(1) });
      for (let i = 0; i < 5; i++) await seedHistory(t, { profileId: viewers[0]!.profileId, titleId: b.id, watchedAt: daysAgo(2) });
      for (const v of viewers) await seedHistory(t, { profileId: v.profileId, titleId: old.id, watchedAt: daysAgo(10) });

      const top = rowOf(await home(u.token), 'top10')!;
      expect(top.items).toHaveLength(10);
      expect(top.hasMore).toBe(false);
      expect(titlesOf(top).slice(0, 4)).toEqual(['Watched By Three', 'Binged By One', 'Filler 11', 'Filler 10']);
      expect(titlesOf(top)).not.toContain('Old Hit');
    });
  });

  describe('row pagination', () => {
    it('continues a genre row with the cursor from the home page, without gaps or duplicates', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      for (let i = 0; i < 25; i++) await seedMovie(t, movies, { title: `Drama ${i}`, genres: ['Drama'], popularity: i % 7 });
      await seedMovie(t, movies, { title: 'Comedy', genres: ['Comedy'] });

      const row = rowOf(await home(u.token), 'genre:drama')!;
      expect(row.items).toHaveLength(20);
      expect(row.hasMore).toBe(true);
      const rest = (await req('GET', `/catalog/rows/genre:drama?cursor=${encodeURIComponent(row.nextCursor!)}`, u.token)).json<RowPage>();
      expect(rest.items).toHaveLength(5);
      expect(rest.nextCursor).toBeNull();
      const all = [...row.items, ...rest.items];
      expect(new Set(all.map((i) => i.id)).size).toBe(25);
      const pops = all.map((i) => Number(i.title.split(' ')[1]) % 7);
      expect(pops).toEqual([...pops].sort((x, y) => y - x));

      // Small pages through the rows endpoint produce the same sequence.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
        const page: RowPage = (await req('GET', `/catalog/rows/genre:drama?limit=7${qs}`, u.token)).json<RowPage>();
        seen.push(...page.items.map((i) => i.id));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all.map((i) => i.id));

      // A cursor only works for the row that issued it.
      const wrong = await req('GET', `/catalog/rows/genre:comedy?cursor=${encodeURIComponent(row.nextCursor!)}`, u.token);
      expect(wrong.statusCode).toBe(400);
      expect((await req('GET', '/catalog/rows/genre:drama?cursor=garbage', u.token)).statusCode).toBe(400);
      const forged = (s: string, k: string[]) => Buffer.from(JSON.stringify({ s, k })).toString('base64url');
      const lastId = row.items[row.items.length - 1]!.id;
      expect((await req('GET', `/catalog/rows/genre:drama?cursor=${forged('genre:drama', ['1e-999', lastId])}`, u.token)).statusCode).toBe(400);
      expect((await req('GET', `/catalog/rows/coming?cursor=${forged('coming', ['2023-02-29', lastId])}`, u.token)).statusCode).toBe(400);
      expect((await req('GET', `/catalog/rows/mylist?cursor=${forged('mylist', ['2024-13-01 00:00:00+00', lastId])}`, u.token)).statusCode).toBe(400);
    });

    it('continues a collection row (batched on the home page) through /catalog/rows in collection order', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const list = [];
      for (let i = 0; i < 24; i++) list.push(await seedMovie(t, movies, { title: `Pick ${String(i).padStart(2, '0')}`, popularity: (i * 13) % 10, maturityLevel: 0 }));
      // Curated order is the reverse of insertion; one item is invisible (mature for a kids profile).
      const mature = await seedMovie(t, movies, { title: 'Pick Mature', maturityLevel: 18 });
      const ordered = [...list].reverse();
      const collection = await seedCollection(t, { name: 'Curated', titleIds: [...ordered.slice(0, 10).map((m) => m.id), mature.id, ...ordered.slice(10).map((m) => m.id)] });

      const kid = await addProfile(t, u, { isKids: true, maturityLevel: 7 });
      for (const token of [u.token, kid.token]) {
        const row = rowOf(await home(token), `collection:${collection.id}`)!;
        expect(row.items).toHaveLength(20);
        const rest = (await req('GET', `/catalog/rows/collection:${collection.id}?cursor=${encodeURIComponent(row.nextCursor!)}`, token)).json<RowPage>();
        const seen = [...titlesOf(row), ...titlesOf(rest)];
        const expected = ordered.map((m) => m.title);
        if (token === u.token) expected.splice(10, 0, 'Pick Mature');
        expect(seen).toEqual(expected);
        expect(rest.nextCursor).toBeNull();
      }
    });

    it('rejects unknown and malformed row ids', async () => {
      const u = await t.createUser();
      expect((await req('GET', '/catalog/rows/genre:nope', u.token)).statusCode).toBe(404);
      expect((await req('GET', '/catalog/rows/collection:00000000-0000-4000-8000-000000000000', u.token)).statusCode).toBe(404);
      expect((await req('GET', '/catalog/rows/because:00000000-0000-4000-8000-000000000000', u.token)).statusCode).toBe(404);
      expect((await req('GET', '/catalog/rows/whatever', u.token)).statusCode).toBe(400);
      expect((await req('GET', '/catalog/rows/genre:drama@cartoons', u.token)).statusCode).toBe(400);
      expect((await req('GET', '/catalog/rows/mylist?limit=500', u.token)).statusCode).toBe(400);
    });

    it('does not resolve "because" rows for titles the profile may not see', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const mature = await seedMovie(t, movies, { title: 'Mature', genres: ['Drama'], maturityLevel: 18 });
      await seedMovie(t, movies, { title: 'Gentle', genres: ['Drama'], maturityLevel: 0 });
      expect((await req('GET', `/catalog/rows/because:${mature.id}`, kid.token)).statusCode).toBe(404);
    });
  });

  describe('new & popular', () => {
    it('lists new titles, episodes coming this week and Top 10 movies / shows', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      await seedMovie(t, movies, { title: 'New Movie', addedAt: daysAgo(1) });
      await seedMovie(t, movies, { title: 'Old Movie', addedAt: daysAgo(400) });
      const inTwoDays = daysFromNow(2);
      await seedShow(t, shows, {
        title: 'Airing Soon',
        addedAt: daysAgo(400),
        seasons: [{ number: 1, episodes: 3, withoutFiles: [3], airDates: { 3: isoDate(inTwoDays) } }],
      });
      await seedShow(t, shows, {
        title: 'Already Here',
        addedAt: daysAgo(400),
        seasons: [{ number: 1, episodes: 1, airDates: { 1: isoDate(daysFromNow(1)) } }],
      });
      await seedShow(t, shows, {
        title: 'Next Month',
        addedAt: daysAgo(400),
        seasons: [{ number: 1, episodes: 2, withoutFiles: [2], airDates: { 2: isoDate(daysFromNow(30)) } }],
      });

      const res = await req('GET', '/catalog/new-and-popular', u.token);
      expect(res.statusCode).toBe(200);
      const { rows } = res.json<NewAndPopularResponse>();
      expect(rows.map((r) => r.id)).toEqual(['new', 'coming', 'top10@movies', 'top10@shows']);
      expect(rows[0]!.title).toBe('New on ViauCloudy');
      expect(titlesOf(rows[0])).toEqual(['New Movie']);
      expect(titlesOf(rows[1])).toEqual(['Airing Soon']);
      const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][inTwoDays.getUTCDay()];
      expect(rows[1]!.items[0]!.badge).toBe(`New Episode ${weekday}`);
      expect(rows[2]!.items.every((i) => i.type === 'movie' && i.rank)).toBe(true);
      expect(titlesOf(rows[3]).sort()).toEqual(['Airing Soon', 'Already Here', 'Next Month']);
    });
  });
});
