import { and, count, desc, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { AdminStats, ENTITLED_STATUSES } from '@viaucloudy/contracts';
import { mediaFiles, plans, subscriptions, titles, users, watchHistory } from '../../db/schema';
import { ADMIN_TAGS, SECURED } from './shared';

const DAY = sql`interval '1 day'`;

/**
 * A subscription that currently grants access — same rule as EntitlementService: an entitled status and, for
 * manual/free grants, not past their end date (Stripe subscriptions are trusted until Stripe says otherwise).
 */
export const entitledSubscription = (): SQL =>
  and(
    inArray(subscriptions.status, [...ENTITLED_STATUSES]),
    or(eq(subscriptions.provider, 'stripe'), isNull(subscriptions.currentPeriodEnd), gt(subscriptions.currentPeriodEnd, sql`now()`)),
  )!;

const n = (expr: SQL) => sql<number>`${expr}`.mapWith(Number);

/** Dashboard numbers. One round of independent aggregate queries, run concurrently. */
export async function loadStats(app: FastifyInstance): Promise<AdminStats> {
  const db = app.db;
  const entitled = entitledSubscription();
  const [currency, userAgg, subAgg, churned, byPlan, titleAgg, fileAgg, playAgg, topTitles, active] = await Promise.all([
    app.services.settings.get('billing.currency'),

    db
      .select({
        total: count(),
        newLast30d: n(sql`count(*) filter (where ${users.createdAt} > now() - 30 * ${DAY})`),
        disabled: n(sql`count(*) filter (where ${users.disabledAt} is not null)`),
      })
      .from(users),

    db
      .select({
        active: n(sql`count(*) filter (where ${entitled} and ${subscriptions.status} = 'active')`),
        trialing: n(sql`count(*) filter (where ${entitled} and ${subscriptions.status} = 'trialing')`),
        pastDue: n(sql`count(*) filter (where ${entitled} and ${subscriptions.status} = 'past_due')`),
      })
      .from(subscriptions),

    // Churn: accounts whose subscription was canceled in the last 30 days and that hold no entitled
    // subscription now (plan switches / replaced grants cancel a row too, but those users are still customers).
    db.execute<{ n: string }>(sql`
      select count(distinct s.user_id) as n
      from ${subscriptions} s
      where s.status = 'canceled'
        and coalesce(s.canceled_at, s.updated_at) > now() - 30 * ${DAY}
        and not exists (
          select 1 from ${subscriptions} cur
          where cur.user_id = s.user_id
            and cur.status in (${sql.join(
              ENTITLED_STATUSES.map((st) => sql`${st}`),
              sql`, `,
            )})
            and (cur.provider = 'stripe' or cur.current_period_end is null or cur.current_period_end > now())
        )`),

    // Every purchasable plan, plus retired plans that still have subscribers.
    db
      .select({
        planId: plans.id,
        name: plans.name,
        isActive: plans.isActive,
        count: n(sql`count(${subscriptions.id}) filter (where ${entitled})`),
        // MRR: paying Stripe subscriptions only (no trials, no complimentary grants), yearly prices / 12.
        mrr: sql<string | null>`sum(case when ${plans.interval} = 'year' then ${plans.priceCents}::numeric / 12 else ${plans.priceCents} end)
          filter (where ${subscriptions.provider} = 'stripe' and ${subscriptions.status} in ('active', 'past_due'))`,
        currency: plans.currency,
      })
      .from(plans)
      .leftJoin(subscriptions, eq(subscriptions.planId, plans.id))
      .groupBy(plans.id)
      .orderBy(plans.sortOrder, plans.name),

    db
      .select({
        movies: n(sql`count(*) filter (where ${titles.type} = 'movie')`),
        shows: n(sql`count(*) filter (where ${titles.type} = 'show')`),
        unmatchedTitles: n(sql`count(*) filter (where ${titles.metadataStatus} = 'unmatched')`),
      })
      .from(titles),

    db
      .select({
        files: n(sql`count(*) filter (where not ${mediaFiles.isMissing} and ${mediaFiles.matchStatus} <> 'ignored')`),
        totalSizeBytes: n(
          sql`coalesce(sum(${mediaFiles.sizeBytes}) filter (where not ${mediaFiles.isMissing} and ${mediaFiles.matchStatus} <> 'ignored'), 0)`,
        ),
        episodes: n(
          sql`count(distinct ${mediaFiles.episodeId}) filter (where not ${mediaFiles.isMissing} and ${mediaFiles.matchStatus} <> 'ignored')`,
        ),
        unmatched: n(sql`count(*) filter (where not ${mediaFiles.isMissing} and ${mediaFiles.matchStatus} = 'unmatched')`),
        missingFiles: n(sql`count(*) filter (where ${mediaFiles.isMissing})`),
      })
      .from(mediaFiles),

    db
      .select({
        last24h: n(sql`count(*) filter (where ${watchHistory.watchedAt} > now() - ${DAY})`),
        last7d: count(),
      })
      .from(watchHistory)
      .where(sql`${watchHistory.watchedAt} > now() - 7 * ${DAY}`),

    db
      .select({
        titleId: watchHistory.titleId,
        title: titles.title,
        type: titles.type,
        poster: titles.posterKey,
        plays: count(),
        viewers: n(sql`count(distinct ${watchHistory.profileId})`),
      })
      .from(watchHistory)
      .innerJoin(titles, eq(titles.id, watchHistory.titleId))
      .where(sql`${watchHistory.watchedAt} > now() - 7 * ${DAY}`)
      .groupBy(watchHistory.titleId, titles.title, titles.type, titles.posterKey)
      .orderBy(desc(count()), desc(sql`count(distinct ${watchHistory.profileId})`), titles.title)
      .limit(10),

    app.services.playback.activeSessions(),
  ]);

  const mrr = byPlan
    .filter((p) => p.currency.toLowerCase() === currency.toLowerCase() && p.mrr !== null)
    .reduce((sum, p) => sum + Number(p.mrr), 0);

  return {
    users: { total: userAgg[0]?.total ?? 0, newLast30d: userAgg[0]?.newLast30d ?? 0, disabled: userAgg[0]?.disabled ?? 0 },
    subscriptions: {
      active: subAgg[0]?.active ?? 0,
      trialing: subAgg[0]?.trialing ?? 0,
      pastDue: subAgg[0]?.pastDue ?? 0,
      canceledLast30d: Number(churned.rows[0]?.n ?? 0),
      byPlan: byPlan.filter((p) => p.isActive || p.count > 0).map((p) => ({ planId: p.planId, name: p.name, count: p.count })),
    },
    revenue: { mrrCents: Math.round(mrr), currency: currency.toLowerCase() },
    library: {
      movies: titleAgg[0]?.movies ?? 0,
      shows: titleAgg[0]?.shows ?? 0,
      episodes: fileAgg[0]?.episodes ?? 0,
      files: fileAgg[0]?.files ?? 0,
      totalSizeBytes: fileAgg[0]?.totalSizeBytes ?? 0,
      unmatched: fileAgg[0]?.unmatched ?? 0,
      unmatchedTitles: titleAgg[0]?.unmatchedTitles ?? 0,
      missingFiles: fileAgg[0]?.missingFiles ?? 0,
    },
    streams: { active: active.length, transcoding: active.filter((s) => s.method === 'transcode').length },
    plays: { last24h: playAgg[0]?.last24h ?? 0, last7d: playAgg[0]?.last7d ?? 0 },
    topTitles,
  };
}

export const statsRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/admin/stats',
    {
      onRequest: [app.authenticate, app.requireAdmin],
      schema: { tags: ADMIN_TAGS, summary: 'Dashboard statistics', security: SECURED, response: { 200: AdminStats } },
    },
    async () => loadStats(app),
  );
};
