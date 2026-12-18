import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminStats } from '@vyntrix/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { subscriptions, users } from '../../db/schema';
import { requester, seedFile, seedHistory, seedLibrary, seedMovie, seedPlayback, seedShow } from './test-support';

const DAY = 86_400_000;

describe('GET /admin/stats', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('aggregates users, access, library, plays, top titles and streams', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const family = await t.createPlan({ slug: 'family', name: 'Family', sortOrder: 1 });
    const friends = await t.createPlan({ slug: 'friends', name: 'Friends', sortOrder: 2 });
    await t.createPlan({ slug: 'retired-empty', name: 'Retired empty', isActive: false, sortOrder: 4 });
    const retired = await t.createPlan({ slug: 'retired', name: 'Retired', isActive: false, sortOrder: 5 });

    const now = Date.now();
    const sub = async (values: Partial<typeof subscriptions.$inferInsert> & { planId: string }) => {
      const u = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values({ userId: u.user.id, provider: 'manual', status: 'active', ...values });
      return u;
    };
    await sub({ planId: family.id }); // has access
    await sub({ planId: friends.id, provider: 'stripe', status: 'past_due' }); // bought in an earlier version: still counts
    await sub({ planId: family.id, currentPeriodEnd: new Date(now - DAY) }); // past its end date: waiting
    await sub({ planId: retired.id }); // keeps the retired level in byPlan
    // Ended 5 days ago (no access now) → counted; given another level → not ended; 60 days ago → too old.
    await sub({ planId: family.id, status: 'canceled', canceledAt: new Date(now - 5 * DAY) });
    const switched = await sub({ planId: family.id, status: 'canceled', canceledAt: new Date(now - 5 * DAY) });
    await t.db.insert(subscriptions).values({ userId: switched.user.id, planId: friends.id, provider: 'manual', status: 'active' });
    await sub({ planId: family.id, status: 'canceled', canceledAt: new Date(now - 60 * DAY) });

    // Users: 7 viewers with access rows + owner created now; one old account, one disabled.
    const old = await t.createUser({ plan: null });
    await t.db.update(users).set({ createdAt: new Date(now - 40 * DAY) }).where(eq(users.id, old.user.id));
    const disabled = await t.createUser({ plan: null });
    await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, disabled.user.id));

    // Library: 2 movies (one with a missing extra file), 1 show (3 episodes, 2 with files), 1 ignored + 1 unmatched file.
    const movies = await seedLibrary(t, 'movies');
    const shows = await seedLibrary(t, 'shows');
    const a = await seedMovie(t, movies, { title: 'Alpha', posterKey: 'poster_alpha' }, [{ sizeBytes: 100 }, { sizeBytes: 999, isMissing: true }]);
    const b = await seedMovie(t, movies, { title: 'Beta', metadataStatus: 'unmatched' }, [{ sizeBytes: 200 }]);
    const show = await seedShow(t, shows, { title: 'Gamma' }, { seasons: [3], withoutFile: ['1x3'] });
    await seedFile(t, movies, { sizeBytes: 50, matchStatus: 'ignored' });
    await seedFile(t, movies, { sizeBytes: 25, matchStatus: 'unmatched' });
    const showSize = show.files.reduce((s, f) => s + f.sizeBytes, 0);

    // Plays: Alpha 3× (2 profiles) in the last 24h, Gamma 2× this week, Beta once 10 days ago.
    const viewer = await t.createUser({ plan: null });
    await seedHistory(t, owner.profileId, a.title.id, { hoursAgo: 1 });
    await seedHistory(t, owner.profileId, a.title.id, { hoursAgo: 2 });
    await seedHistory(t, viewer.profileId, a.title.id, { hoursAgo: 3 });
    await seedHistory(t, viewer.profileId, show.title.id, { episodeId: show.episodes[0]!.id, hoursAgo: 48 });
    await seedHistory(t, viewer.profileId, show.title.id, { episodeId: show.episodes[1]!.id, hoursAgo: 72 });
    await seedHistory(t, viewer.profileId, b.title.id, { hoursAgo: 240 });

    // Streams: one direct play + one transcode active; one ended and one with a stale heartbeat are not.
    await seedPlayback(t, viewer, a.files[0]!);
    await seedPlayback(t, owner, show.files[0]!, { method: 'transcode' });
    await seedPlayback(t, owner, b.files[0]!, { endedAt: new Date(), state: 'ended' });
    await seedPlayback(t, viewer, b.files[0]!, { lastHeartbeatAt: new Date(now - 3_600_000) });

    const res = await req('GET', '/admin/stats', owner.token);
    expect(res.statusCode).toBe(200);
    const stats = res.json<AdminStats>();

    // 7 viewers + owner + old + disabled + viewer
    expect(stats.users).toEqual({ total: 11, newLast30d: 10, disabled: 1 });
    // Waiting: past its end date, ended 5 and 60 days ago, the old account and the viewer (never the owner or
    // a disabled account).
    expect(stats.access).toMatchObject({ active: 4, waiting: 5, endedLast30d: 1 });
    expect(stats.access.byPlan).toEqual([
      { planId: family.id, name: 'Family', count: 1 },
      { planId: friends.id, name: 'Friends', count: 2 },
      { planId: retired.id, name: 'Retired', count: 1 },
    ]);
    expect(stats.library).toEqual({
      movies: 2,
      shows: 1,
      episodes: 2,
      files: 5,
      totalSizeBytes: 100 + 200 + 25 + showSize,
      unmatched: 1,
      unmatchedTitles: 1,
      missingFiles: 1,
    });
    expect(stats.plays).toEqual({ last24h: 3, last7d: 5 });
    expect(stats.topTitles).toEqual([
      { titleId: a.title.id, title: 'Alpha', type: 'movie', poster: 'poster_alpha', plays: 3, viewers: 2 },
      { titleId: show.title.id, title: 'Gamma', type: 'show', poster: null, plays: 2, viewers: 1 },
    ]);
    expect(stats.streams).toEqual({ active: 2, transcoding: 1 });
  });

  it('works on an empty server', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const stats = (await req('GET', '/admin/stats', owner.token)).json<AdminStats>();
    expect(stats.users.total).toBe(1);
    expect(stats.access).toEqual({ active: 0, waiting: 0, endedLast30d: 0, byPlan: [] });
    expect(stats.library).toMatchObject({ movies: 0, files: 0, totalSizeBytes: 0 });
    expect(stats.topTitles).toEqual([]);
    expect(stats.streams).toEqual({ active: 0, transcoding: 0 });
  });
});
