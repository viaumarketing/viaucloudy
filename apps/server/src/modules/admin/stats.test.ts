import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminStats } from '@viaucloudy/contracts';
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

  it('aggregates users, subscriptions, MRR, library, plays, top titles and streams', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const monthly = await t.createPlan({ slug: 'monthly', name: 'Monthly', priceCents: 1000, currency: 'usd', interval: 'month', sortOrder: 1 });
    const yearly = await t.createPlan({ slug: 'yearly', name: 'Yearly', priceCents: 12000, currency: 'usd', interval: 'year', sortOrder: 2 });
    const euro = await t.createPlan({ slug: 'euro', name: 'Euro', priceCents: 900, currency: 'eur', sortOrder: 3 });
    await t.createPlan({ slug: 'retired-empty', name: 'Retired empty', isActive: false, sortOrder: 4 });
    const retired = await t.createPlan({ slug: 'retired', name: 'Retired', isActive: false, priceCents: 500, sortOrder: 5 });

    const now = Date.now();
    const sub = async (values: Partial<typeof subscriptions.$inferInsert> & { planId: string }) => {
      const u = await t.createUser({ plan: null });
      await t.db.insert(subscriptions).values({ userId: u.user.id, provider: 'stripe', status: 'active', ...values });
      return u;
    };
    await sub({ planId: monthly.id }); // MRR 1000, active
    await sub({ planId: yearly.id, status: 'past_due' }); // MRR 12000/12, past_due
    await sub({ planId: monthly.id, status: 'trialing', trialEnd: new Date(now + 7 * DAY) }); // trial: no MRR
    await sub({ planId: monthly.id, provider: 'manual' }); // complimentary: active, no MRR
    await sub({ planId: monthly.id, provider: 'manual', currentPeriodEnd: new Date(now - DAY) }); // expired grant: ignored
    await sub({ planId: euro.id }); // other currency: active, not in USD MRR
    await sub({ planId: retired.id, provider: 'manual' }); // keeps the retired plan in byPlan
    // Churned 5 days ago (no current subscription) → counted; switched plans → not churn; 60 days ago → too old.
    await sub({ planId: monthly.id, status: 'canceled', canceledAt: new Date(now - 5 * DAY) });
    const switched = await sub({ planId: monthly.id, status: 'canceled', canceledAt: new Date(now - 5 * DAY) });
    await t.db.insert(subscriptions).values({ userId: switched.user.id, planId: yearly.id, provider: 'manual', status: 'active' });
    await sub({ planId: monthly.id, status: 'canceled', canceledAt: new Date(now - 60 * DAY) });

    // Users: 10 subscribers + owner created now; one old account, one disabled.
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

    // 10 subscribers + owner + old + disabled + viewer
    expect(stats.users).toEqual({ total: 14, newLast30d: 13, disabled: 1 });
    expect(stats.subscriptions).toMatchObject({ active: 5, trialing: 1, pastDue: 1, canceledLast30d: 1 });
    expect(stats.subscriptions.byPlan).toEqual([
      { planId: monthly.id, name: 'Monthly', count: 3 },
      { planId: yearly.id, name: 'Yearly', count: 2 },
      { planId: euro.id, name: 'Euro', count: 1 },
      { planId: retired.id, name: 'Retired', count: 1 },
    ]);
    expect(stats.revenue).toEqual({ mrrCents: 2000, currency: 'usd' });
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

  it('reports MRR in the configured billing currency', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const euro = await t.createPlan({ slug: 'euro', priceCents: 900, currency: 'eur' });
    const u = await t.createUser({ plan: null });
    await t.db.insert(subscriptions).values({ userId: u.user.id, planId: euro.id, provider: 'stripe', status: 'active' });
    await t.app.services.settings.set('billing.currency', 'eur');

    const stats = (await req('GET', '/admin/stats', owner.token)).json<AdminStats>();
    expect(stats.revenue).toEqual({ mrrCents: 900, currency: 'eur' });
  });

  it('works on an empty server', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    const stats = (await req('GET', '/admin/stats', owner.token)).json<AdminStats>();
    expect(stats.users.total).toBe(1);
    expect(stats.subscriptions).toEqual({ active: 0, trialing: 0, pastDue: 0, canceledLast30d: 0, byPlan: [] });
    expect(stats.revenue.mrrCents).toBe(0);
    expect(stats.library).toMatchObject({ movies: 0, files: 0, totalSizeBytes: 0 });
    expect(stats.topTitles).toEqual([]);
    expect(stats.streams).toEqual({ active: 0, transcoding: 0 });
  });
});
