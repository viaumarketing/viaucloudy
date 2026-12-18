import { and, count, desc, eq, inArray, isNotNull, lte, not, notInArray, sql, type SQL } from 'drizzle-orm';
import { ENTITLED_STATUSES, type AdminPlan, type Plan, type SubscriptionSummary } from '@vyntrix/contracts';
import type { DbOrTx } from '../../db/client';
import { libraries, planLibraries, plans, subscriptions } from '../../db/schema';

type PlanRow = typeof plans.$inferSelect;
type SubscriptionRow = typeof subscriptions.$inferSelect;

/** Shared serializers for access levels and access (used by the access module, auth /me and admin). */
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
    maxStreams: p.maxStreams,
    maxProfiles: p.maxProfiles,
    maxQuality: p.maxQuality,
    downloadsEnabled: p.downloadsEnabled,
    maxDownloadDevices: p.maxDownloadDevices,
    libraryNames: p.restrictLibraries ? (libsByPlan.get(p.id) ?? []) : null,
  }));
}

export async function serializePlan(db: DbOrTx, row: PlanRow): Promise<Plan> {
  return (await serializePlans(db, [row]))[0]!;
}

/** Admin view of levels: viewer fields + settings, library ids and live account counts (3 queries total). */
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
      .where(and(inArray(subscriptions.planId, ids), inArray(subscriptions.status, [...ENTITLED_STATUSES]), not(endedByDate(new Date()))))
      .groupBy(subscriptions.planId),
  ]);
  const libIds = new Map<string, string[]>();
  for (const r of libRows) libIds.set(r.planId, [...(libIds.get(r.planId) ?? []), r.libraryId]);
  const counts = new Map(countRows.map((r) => [r.planId, Number(r.n)]));
  return rows.map((p, i) => ({
    ...base[i]!,
    isActive: p.isActive,
    isDefault: p.isDefault,
    sortOrder: p.sortOrder,
    restrictLibraries: p.restrictLibraries,
    libraryIds: libIds.get(p.id) ?? [],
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
  };
}

/**
 * SQL: access whose end date has passed. Such rows are over even while their status still says `active` (the
 * hourly `access.expire` job marks them canceled) — mirrors EntitlementService.
 */
export function endedByDate(now: Date): SQL {
  return and(isNotNull(subscriptions.currentPeriodEnd), lte(subscriptions.currentPeriodEnd, now))!;
}

/** Terminal statuses — access in one of these never becomes active again. */
export const TERMINAL_STATUSES = ['canceled', 'incomplete_expired'] as const;

export const isTerminalStatus = (status: SubscriptionRow['status']): boolean =>
  (TERMINAL_STATUSES as readonly string[]).includes(status);

/** Same rule as EntitlementService: an entitled status, and not past its end date. */
export function isEntitledSubscription(sub: Pick<SubscriptionRow, 'status' | 'currentPeriodEnd'>, now = new Date()): boolean {
  if (!ENTITLED_STATUSES.includes(sub.status)) return false;
  return !sub.currentPeriodEnd || sub.currentPeriodEnd > now;
}

/**
 * The user's current access row with its level, or null: the newest non-terminal row, preferring one that
 * grants access (so it is the same row EntitlementService uses). Rows past their end date count as ended even
 * before the hourly expiry job marks them canceled.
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
    .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES]), not(endedByDate(now))))
    .orderBy(sql`case when ${inArray(subscriptions.status, [...ENTITLED_STATUSES])} then 0 else 1 end`, desc(subscriptions.createdAt))
    .limit(1);
  return row ?? null;
}

/** The user's current access (see getCurrentSubscriptionRow), or null. Used by GET /auth/me. */
export async function getSubscriptionSummary(db: DbOrTx, userId: string): Promise<SubscriptionSummary | null> {
  const row = await getCurrentSubscriptionRow(db, userId);
  if (!row) return null;
  return serializeSubscription(row.sub, await serializePlan(db, row.plan));
}
