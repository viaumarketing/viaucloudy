import { and, desc, eq, inArray } from 'drizzle-orm';
import { ENTITLED_STATUSES, type Quality, type SubscriptionStatus } from '@viaucloudy/contracts';
import type { Db } from '../db/client';
import { planLibraries, plans, subscriptions, users } from '../db/schema';

/** What an account is allowed to do right now. Computed from its current subscription + plan. */
export interface Entitlements {
  /** True when the account may watch content (entitled subscription, or owner/admin). */
  active: boolean;
  planId: string | null;
  planName: string | null;
  subscriptionId: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  maxStreams: number;
  maxProfiles: number;
  maxQuality: Quality;
  downloadsEnabled: boolean;
  maxDownloadDevices: number;
  /** Library ids the account can access; `null` means every library. */
  libraryIds: string[] | null;
  currentPeriodEnd: Date | null;
  /** Owners/admins always have full access to their own server without a subscription. */
  isStaff: boolean;
}

export const STAFF_ENTITLEMENTS: Omit<Entitlements, 'isStaff'> = {
  active: true,
  planId: null,
  planName: 'Staff',
  subscriptionId: null,
  subscriptionStatus: null,
  maxStreams: 10,
  maxProfiles: 5,
  maxQuality: '2160p',
  downloadsEnabled: true,
  maxDownloadDevices: 10,
  libraryIds: null,
  currentPeriodEnd: null,
};

export const NO_ENTITLEMENTS: Entitlements = {
  active: false,
  planId: null,
  planName: null,
  subscriptionId: null,
  subscriptionStatus: null,
  maxStreams: 0,
  maxProfiles: 1, // a non-subscriber can still create their first profile and browse the storefront
  maxQuality: '480p',
  downloadsEnabled: false,
  maxDownloadDevices: 0,
  libraryIds: [],
  currentPeriodEnd: null,
  isStaff: false,
};

/**
 * Entitlement resolution. The billing module keeps subscriptions up to date (Stripe webhooks, manual grants)
 * and MUST call `invalidate(userId)` after changing a user's subscription or a plan.
 */
export class EntitlementService {
  private cache = new Map<string, { value: Entitlements; expires: number }>();
  private static TTL_MS = 30_000;

  constructor(private readonly db: Db) {}

  invalidate(userId?: string): void {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }

  async getForUser(userId: string): Promise<Entitlements> {
    const hit = this.cache.get(userId);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = await this.compute(userId);
    this.cache.set(userId, { value, expires: Date.now() + EntitlementService.TTL_MS });
    return value;
  }

  private async compute(userId: string): Promise<Entitlements> {
    const [user] = await this.db.select({ role: users.role, disabledAt: users.disabledAt }).from(users).where(eq(users.id, userId));
    if (!user || user.disabledAt) return NO_ENTITLEMENTS;
    const isStaff = user.role === 'owner' || user.role === 'admin';

    const now = new Date();
    const rows = await this.db
      .select({ sub: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, [...ENTITLED_STATUSES])))
      .orderBy(desc(subscriptions.createdAt));
    const current = rows.find((r) => !r.sub.currentPeriodEnd || r.sub.currentPeriodEnd > now || r.sub.provider === 'stripe');

    if (!current) return isStaff ? { ...STAFF_ENTITLEMENTS, isStaff } : NO_ENTITLEMENTS;

    let libraryIds: string[] | null = null;
    if (current.plan.restrictLibraries) {
      const libs = await this.db
        .select({ libraryId: planLibraries.libraryId })
        .from(planLibraries)
        .where(eq(planLibraries.planId, current.plan.id));
      libraryIds = libs.map((l) => l.libraryId);
    }

    const fromPlan: Entitlements = {
      active: true,
      planId: current.plan.id,
      planName: current.plan.name,
      subscriptionId: current.sub.id,
      subscriptionStatus: current.sub.status,
      maxStreams: current.plan.maxStreams,
      maxProfiles: current.plan.maxProfiles,
      maxQuality: current.plan.maxQuality,
      downloadsEnabled: current.plan.downloadsEnabled,
      maxDownloadDevices: current.plan.maxDownloadDevices,
      libraryIds,
      currentPeriodEnd: current.sub.currentPeriodEnd,
      isStaff,
    };
    // Staff keep full access even if they also hold a (smaller) plan, e.g. for testing the storefront.
    return isStaff ? { ...STAFF_ENTITLEMENTS, ...pickStaffSafe(fromPlan), isStaff } : fromPlan;
  }
}

function pickStaffSafe(e: Entitlements): Partial<Entitlements> {
  return {
    planId: e.planId,
    planName: e.planName,
    subscriptionId: e.subscriptionId,
    subscriptionStatus: e.subscriptionStatus,
    currentPeriodEnd: e.currentPeriodEnd,
  };
}
