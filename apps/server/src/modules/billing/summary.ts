import { and, count, desc, eq, inArray, isNotNull, lte, not, notInArray, sql, type SQL } from 'drizzle-orm';
import { ENTITLED_STATUSES, type AdminPlan, type Plan, type SubscriptionSummary } from '@viaucloudy/contracts';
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
      .where(inArray(planLibraries.planId, restricted))
      .orderBy(libraries.sortOrder, libraries.name);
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

/** Admin view of plans: public fields + linkage, library ids and live subscriber counts (3 queries total). */
export async function serializeAdminPlans(db: DbOrTx, rows: PlanRow[]): Promise<AdminPlan[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [base, libRows, countRows] = await Promise.all([
    serializePlans(db, rows),
    db
      .select({ planId: planLibraries.planId, libraryId: planLibraries.libraryId })
      .from(planLibraries)
      .where(inArray(planLibraries.planId, ids)),
    db
      .select({ planId: subscriptions.planId, n: count() })
      .from(subscriptions)
      .where(and(inArray(subscriptions.planId, ids), inArray(subscriptions.status, [...ENTITLED_STATUSES]), not(expiredGrant(new Date()))))
      .groupBy(subscriptions.planId),
  ]);
  const libIds = new Map<string, string[]>();
  for (const r of libRows) libIds.set(r.planId, [...(libIds.get(r.planId) ?? []), r.libraryId]);
  const counts = new Map(countRows.map((r) => [r.planId, Number(r.n)]));
  return rows.map((p, i) => ({
    ...base[i]!,
    isActive: p.isActive,
    sortOrder: p.sortOrder,
    restrictLibraries: p.restrictLibraries,
    libraryIds: libIds.get(p.id) ?? [],
    stripeProductId: p.stripeProductId,
    stripePriceId: p.stripePriceId,
    subscriberCount: counts.get(p.id) ?? 0,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }));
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

/**
 * SQL: a manual/free grant whose end date has passed. Such rows are over even while their status still says
 * `active` (the hourly `billing.expire-grants` job marks them canceled) — mirrors EntitlementService.
 */
export function expiredGrant(now: Date): SQL {
  return and(
    inArray(subscriptions.provider, ['manual', 'free']),
    isNotNull(subscriptions.currentPeriodEnd),
    lte(subscriptions.currentPeriodEnd, now),
  )!;
}

/** Terminal statuses — a subscription in one of these never becomes active again. */
export const TERMINAL_STATUSES = ['canceled', 'incomplete_expired'] as const;

export const isTerminalStatus = (status: SubscriptionRow['status']): boolean =>
  (TERMINAL_STATUSES as readonly string[]).includes(status);

/**
 * Same rule as EntitlementService: an entitled status, and (for manual/free grants) not past its end date.
 * Stripe subscriptions are trusted until Stripe says otherwise (renewals arrive via webhook).
 */
export function isEntitledSubscription(sub: Pick<SubscriptionRow, 'status' | 'provider' | 'currentPeriodEnd'>, now = new Date()): boolean {
  if (!ENTITLED_STATUSES.includes(sub.status)) return false;
  return sub.provider === 'stripe' || !sub.currentPeriodEnd || sub.currentPeriodEnd > now;
}

/**
 * The user's current subscription row with its plan, or null: the newest non-terminal subscription, preferring
 * one that grants access (so it is the same row EntitlementService uses). Manual/free grants past their end
 * date count as ended even before the hourly expiry job marks them canceled.
 */
export async function getCurrentSubscriptionRow(
  db: DbOrTx,
  userId: string,
  now = new Date(),
): Promise<{ sub: SubscriptionRow; plan: PlanRow } | null> {
  const [row] = await db
    .select({ sub: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES]), not(expiredGrant(now))))
    .orderBy(sql`case when ${inArray(subscriptions.status, [...ENTITLED_STATUSES])} then 0 else 1 end`, desc(subscriptions.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * The user's current subscription (see getCurrentSubscriptionRow), or null.
 * Used by GET /billing/subscription and GET /auth/me.
 */
export async function getSubscriptionSummary(db: DbOrTx, userId: string): Promise<SubscriptionSummary | null> {
  const row = await getCurrentSubscriptionRow(db, userId);
  if (!row) return null;
  return serializeSubscription(row.sub, await serializePlan(db, row.plan));
}
