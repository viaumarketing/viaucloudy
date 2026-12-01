import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminTitleDetail, HomeResponse, SearchResponse, SeasonEpisodes, TitleCardPage, TitleDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { seasons, titles } from '../../db/schema';
import { requester as adminRequester } from '../admin/test-support';
import { daysAgo, daysFromNow, requester, seedLibrary, seedMovie, seedShow } from './catalog.fixtures';

/** Scheduled releases: "coming soon" titles and seasons (titles.available_from / seasons.available_from). */
describe('scheduled releases (coming soon)', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let viewer: TestUser;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    viewer = await t.createUser();
  });

  const get = async <T>(url: string, token = viewer.token) => {
    const res = await req('GET', url, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<T>();
  };
  const rowOf = (home: HomeResponse, id: string) => home.rows.find((r) => r.id === id);
  const start = (body: Record<string, unknown>, token = viewer.token) =>
    req('POST', '/playback/start', token, {
      capabilities: { platform: 'web', containers: ['mp4'], videoCodecs: ['h264'], audioCodecs: ['aac'], maxResolution: { width: 1920, height: 1080 }, hdr: [], supportsHls: true, supportsDirectPlay: true },
      ...body,
    });

  it('a scheduled movie is only in Coming Soon, search and its own page — not playable until its date', async () => {
    const movies = await seedLibrary(t, { type: 'movies' });
    const released = await seedMovie(t, movies, { title: 'Out Now', addedAt: daysAgo(3) });
    const scheduled = await seedMovie(t, movies, { title: 'Lighthouse Premiere', addedAt: daysAgo(1) });
    const when = daysFromNow(10);
    await t.db.update(titles).set({ availableFrom: when }).where(eq(titles.id, scheduled.id));

    const home = await get<HomeResponse>('/catalog/home');
    const ids = (id: string) => rowOf(home, id)?.items.map((i) => i.id) ?? [];
    expect(ids('upcoming')).toEqual([scheduled.id]);
    expect(rowOf(home, 'upcoming')!.title).toBe('Coming Soon');
    const card = rowOf(home, 'upcoming')!.items[0]!;
    expect(card.comingSoon).toEqual({ availableFrom: when.toISOString(), seasonNumber: null });
    expect(card.badge).toMatch(/^Coming [A-Z][a-z]{2} \d{1,2}$/);
    // Left out of every other row (New Releases, Trending …) and of the browse grids.
    for (const row of home.rows.filter((r) => r.id !== 'upcoming')) expect(row.items.map((i) => i.id)).not.toContain(scheduled.id);
    expect(ids('new')).toEqual([released.id]);
    const grid = await get<TitleCardPage>('/catalog/browse?type=movies');
    expect(grid.items.map((i) => i.id)).toEqual([released.id]);

    // Findable, with its own page: the date, no Play.
    const found = await get<SearchResponse>('/search?q=lighthouse');
    expect(found.results.map((x) => x.id)).toEqual([scheduled.id]);
    const page = await get<TitleDetail>(`/titles/${scheduled.id}`);
    expect(page.playTarget).toBeNull();
    expect(page.comingSoon?.availableFrom).toBe(when.toISOString());

    // My List works; playback is refused with the date.
    expect((await req('PUT', `/my-list/${scheduled.id}`, viewer.token)).statusCode).toBe(200);
    const myList = await get<TitleCardPage>('/my-list');
    expect(myList.items.map((i) => i.id)).toEqual([scheduled.id]);
    const refused = await start({ titleId: scheduled.id });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: { code: 'coming_soon', details: { availableFrom: when.toISOString() } } });

    // On the date it is an ordinary title again.
    await t.db.update(titles).set({ availableFrom: daysAgo(0.001) }).where(eq(titles.id, scheduled.id));
    const after = await get<HomeResponse>('/catalog/home');
    expect(rowOf(after, 'upcoming')).toBeUndefined();
    expect(rowOf(after, 'new')!.items.map((i) => i.id)).toContain(scheduled.id);
    expect((await get<TitleDetail>(`/titles/${scheduled.id}`)).playTarget?.label).toBe('Play');
    // (The fixture files are not real media: past the release gate, playback fails later for that reason.)
    expect((await start({ titleId: scheduled.id })).json().error?.code).not.toBe('coming_soon');
  });

  it('a scheduled season of a show keeps the rest playable and announces the new season', async () => {
    const shows = await seedLibrary(t, { type: 'shows' });
    const s = await seedShow(t, shows, {
      title: 'Kitsune Circuit',
      seasons: [
        { number: 1, episodes: 2 },
        { number: 2, episodes: 2 },
      ],
    });
    const when = daysFromNow(5);
    await t.db.update(seasons).set({ availableFrom: when }).where(and(eq(seasons.titleId, s.show.id), eq(seasons.seasonNumber, 2)));

    const page = await get<TitleDetail>(`/titles/${s.show.id}`);
    expect(page.playTarget?.label).toBe('Play S1:E1');
    expect(page.comingSoon).toEqual({ availableFrom: when.toISOString(), seasonNumber: 2 });
    expect(page.badge).toMatch(/^Season 2 on [A-Z][a-z]{2} \d{1,2}$/);
    expect(page.seasons.map((x) => [x.seasonNumber, x.availableFrom])).toEqual([
      [1, null],
      [2, when.toISOString()],
    ]);
    const s2 = await get<SeasonEpisodes>(`/titles/${s.show.id}/seasons/2`);
    expect(s2.episodes.map((e) => [e.available, e.availableFrom])).toEqual([
      [false, when.toISOString()],
      [false, when.toISOString()],
    ]);
    // Still in the normal rows (season 1 is out) and in Coming Soon for its new season.
    const home = await get<HomeResponse>('/catalog/home');
    expect(rowOf(home, 'upcoming')!.items.map((i) => i.id)).toEqual([s.show.id]);
    expect(rowOf(home, 'trending')!.items.map((i) => i.id)).toContain(s.show.id);

    const refused = await start({ titleId: s.show.id, episodeId: s.ep(2, 1).id });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: { code: 'coming_soon' } });
    expect((await start({ titleId: s.show.id, episodeId: s.ep(1, 2).id })).json().error?.code).not.toBe('coming_soon');
  });

  it('a show whose only season is scheduled is "coming soon" as a whole', async () => {
    const shows = await seedLibrary(t, { type: 'shows' });
    const s = await seedShow(t, shows, { title: 'Brand New Show', seasons: [{ number: 1, episodes: 2 }] });
    const when = daysFromNow(3);
    await t.db.update(seasons).set({ availableFrom: when }).where(eq(seasons.titleId, s.show.id));
    const home = await get<HomeResponse>('/catalog/home');
    expect(rowOf(home, 'upcoming')!.items.map((i) => i.id)).toEqual([s.show.id]);
    expect(rowOf(home, 'trending')?.items.map((i) => i.id) ?? []).not.toContain(s.show.id);
    expect((await get<TitleDetail>(`/titles/${s.show.id}`)).playTarget).toBeNull();
    const whole = await start({ titleId: s.show.id });
    expect(whole.statusCode).toBe(403);
    expect(whole.json()).toMatchObject({ error: { code: 'coming_soon', details: { availableFrom: when.toISOString() } } });
  });

  it('admins schedule titles and seasons; the dates show in the admin title page', async () => {
    const admin = await t.createUser({ role: 'admin', plan: null });
    const areq = adminRequester(t);
    const shows = await seedLibrary(t, { type: 'shows' });
    const s = await seedShow(t, shows, { title: 'Nebula Couriers', seasons: [{ number: 1, episodes: 1 }, { number: 2, episodes: 1 }] });
    const when = daysFromNow(7).toISOString();

    const titleRes = await areq('PATCH', `/admin/titles/${s.show.id}`, admin.token, { availableFrom: when });
    expect(titleRes.statusCode, titleRes.body).toBe(200);
    expect(titleRes.json<AdminTitleDetail>()).toMatchObject({ availableFrom: when, isLocked: false });

    const season2 = (await t.db.select().from(seasons).where(and(eq(seasons.titleId, s.show.id), eq(seasons.seasonNumber, 2))))[0]!;
    const seasonRes = await areq('PATCH', `/admin/seasons/${season2.id}`, admin.token, { availableFrom: when });
    expect(seasonRes.statusCode, seasonRes.body).toBe(200);
    const detail = seasonRes.json<AdminTitleDetail>();
    expect(detail.seasons.map((x) => [x.seasonNumber, x.availableFrom])).toEqual([
      [1, null],
      [2, when],
    ]);
    // Clearing releases at once.
    await areq('PATCH', `/admin/titles/${s.show.id}`, admin.token, { availableFrom: null });
    expect((await get<TitleDetail>(`/titles/${s.show.id}`)).playTarget?.label).toBe('Play S1:E1');
    // Viewers cannot schedule.
    expect((await areq('PATCH', `/admin/seasons/${season2.id}`, viewer.token, { availableFrom: null })).statusCode).toBe(403);
  });
});
