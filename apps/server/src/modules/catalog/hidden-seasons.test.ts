import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminTitleDetail, HomeResponse, TitleDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { seasons } from '../../db/schema';
import { requester as adminRequester } from '../admin/test-support';
import { requester, seedLibrary, seedProgress, seedShow } from './catalog.fixtures';

/** Seasons an admin hides (`seasons.is_hidden`) do not exist for viewers. */
describe('hidden seasons', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let areq: ReturnType<typeof adminRequester>;
  let viewer: TestUser;
  let admin: TestUser;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
    areq = adminRequester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    viewer = await t.createUser();
    admin = await t.createUser({ role: 'admin', plan: null });
  });

  const get = async <T>(url: string) => {
    const res = await req('GET', url, viewer.token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<T>();
  };
  const seasonId = async (titleId: string, n: number) =>
    (await t.db.select().from(seasons).where(and(eq(seasons.titleId, titleId), eq(seasons.seasonNumber, n))))[0]!.id;

  it('a hidden season disappears from the title page, the cards, next up and playback; showing it brings it back', async () => {
    const shows = await seedLibrary(t, { type: 'shows' });
    const s = await seedShow(t, shows, {
      title: 'Nebula Couriers',
      seasons: [
        { number: 1, episodes: 2 },
        { number: 2, episodes: 2 },
        { number: 3, episodes: 2 },
      ],
    });
    // Finished season 1: "next up" would be S2:E1.
    await seedProgress(t, { profileId: viewer.profileId, titleId: s.show.id, episodeId: s.ep(1, 2).id, positionMs: 6_000_000, completed: true });

    const res = await areq('PATCH', `/admin/seasons/${await seasonId(s.show.id, 2)}`, admin.token, { isHidden: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<AdminTitleDetail>().seasons.map((x) => [x.seasonNumber, x.isHidden])).toEqual([
      [1, false],
      [2, true],
      [3, false],
    ]);

    const page = await get<TitleDetail>(`/titles/${s.show.id}`);
    expect(page.seasons.map((x) => x.seasonNumber)).toEqual([1, 3]);
    expect(page.seasonCount).toBe(2);
    expect(page.playTarget?.label).toBe('Play S3:E1');
    expect((await req('GET', `/titles/${s.show.id}/seasons/2`, viewer.token)).statusCode).toBe(404);

    const home = await get<HomeResponse>('/catalog/home');
    const card = home.rows.flatMap((r) => r.items).find((i) => i.id === s.show.id);
    expect(card?.seasonCount).toBe(2);

    const play = await req('POST', '/playback/start', viewer.token, {
      titleId: s.show.id,
      episodeId: s.ep(2, 1).id,
      capabilities: { platform: 'web', containers: ['mp4'], videoCodecs: ['h264'], audioCodecs: ['aac'], maxResolution: { width: 1920, height: 1080 }, hdr: [], supportsHls: true, supportsDirectPlay: true },
    });
    expect(play.statusCode).toBe(404);

    // Shown again: everything is back.
    await areq('PATCH', `/admin/seasons/${await seasonId(s.show.id, 2)}`, admin.token, { isHidden: false });
    const again = await get<TitleDetail>(`/titles/${s.show.id}`);
    expect(again.seasons.map((x) => x.seasonNumber)).toEqual([1, 2, 3]);
    expect(again.playTarget?.label).toBe('Play S2:E1');
  });

  it('a show whose only season is hidden is not shown to viewers at all; admins must send something to change', async () => {
    const shows = await seedLibrary(t, { type: 'shows' });
    const s = await seedShow(t, shows, { title: 'Only One Season', seasons: [{ number: 1, episodes: 2 }] });
    await areq('PATCH', `/admin/seasons/${await seasonId(s.show.id, 1)}`, admin.token, { isHidden: true });
    expect((await req('GET', `/titles/${s.show.id}`, viewer.token)).statusCode).toBe(404);
    const home = await get<HomeResponse>('/catalog/home');
    expect(home.rows.flatMap((r) => r.items).map((i) => i.id)).not.toContain(s.show.id);
    expect((await areq('PATCH', `/admin/seasons/${await seasonId(s.show.id, 1)}`, admin.token, {})).statusCode).toBe(400);
  });
});
