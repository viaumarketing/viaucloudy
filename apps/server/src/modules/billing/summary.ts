import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { Plan, SubscriptionSummary } from '@viaucloudy/contracts';
import type { DbOrTx } from '../../db/client';
import { libraries, planLibraries, plans, subscriptions } from '../../db/schema';

type PlanRow = typeof plans.$inferSelect;
type SubscriptionRow = typeof subscriptions.$inferSelect;

/** Shared serializers for plans/subscriptions (used by billing, auth /me and admin). */
export async function serializePlans(db: DbOrTx, rows: PlanRow[]): Promise<Plan[]> {
  const restricted = rows.filter((p) => p.restrictLibraries).map((p) => p.id);
  const libsByPlan = new Map<string, string[]>();
  if (restricted.length) {
    const libRows = await db
      .select({ planId: planLibraries.planId, name: libraries.name })
      .from(planLibraries)
      .innerJoin(libraries, eq(libraries.id, planLibraries.libraryId))
      .where(inArray(planLibraries.planId, restricted));
    for (const r of libRows) libsByPlan.set(r.planId, [...(libsByPlan.get(r.planId) ?? []), r.name]);
  }
  return rows.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    priceCents: p.priceCents,
    currency: p.currency,
    interval: p.interval,
    trialDays: p.trialDays,
    maxStreams: p.maxStreams,
    maxProfiles: p.maxProfiles,
    maxQuality: p.maxQuality,
    downloadsEnabled: p.downloadsEnabled,
    maxDownloadDevices: p.maxDownloadDevices,
    features: p.features,
    isFeatured: p.isFeatured,
    libraryNames: p.restrictLibraries ? (libsByPlan.get(p.id) ?? []) : null,
  }));
}

export async function serializePlan(db: DbOrTx, row: PlanRow): Promise<Plan> {
  return (await serializePlans(db, [row]))[0]!;
}

export function serializeSubscription(sub: SubscriptionRow, plan: Plan): SubscriptionSummary {
  return {
    id: sub.id,
    plan,
    provider: sub.provider,
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    trialEnd: sub.trialEnd?.toISOString() ?? null,
  };
}

/** Terminal statuses — a subscription in one of these never becomes active again. */
export const TERMINAL_STATUSES = ['canceled', 'incomplete_expired'] as const;

/**
 * The user's current (most recent non-terminal) subscription, or null.
 * Used by GET /billing/subscription and GET /auth/me.
 */
export async function getSubscriptionSummary(db: DbOrTx, userId: string): Promise<SubscriptionSummary | null> {
  const [row] = await db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES])))
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);
  if (!row) return null;
  return serializeSubscription(row.sub, await serializePlan(db, row.plan));
}
