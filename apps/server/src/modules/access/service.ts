import { and, desc, eq, inArray, isNotNull, lte, notInArray, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { ENTITLED_STATUSES, type SubscriptionSummary } from '@vyntrix/contracts';
import type { DbOrTx } from '../../db/client';
import { plans, subscriptions, users } from '../../db/schema';
import { errors } from '../../lib/errors';
import type { Services } from '../../services';
import type { AccessService, SignupAccess } from '../../services/types';
import { InviteBook } from './invites';
import { LevelCatalog, type Actor } from './levels';
import { serializePlan, serializeSubscription, TERMINAL_STATUSES } from './summary';

type SubscriptionRow = typeof subscriptions.$inferSelect;

/** Background jobs owned by the access module. */
export const ACCESS_JOBS = {
  /** Ends access whose `currentPeriodEnd` has passed. */
  expire: 'access.expire',
} as const;

/**
 * Serializes access writes of one user until the surrounding transaction ends (advisory lock, so other modules'
 * writes to the users row are never blocked). Prevents two concurrent grants from both creating a "current" row.
 */
async function lockUserAccess(tx: DbOrTx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`access:user:${userId}`}, 0))`);
}

/**
 * Who may watch: access levels, the access of each account, invite links and the expiry job.
 *
 * Invariants:
 *  - At most one live (non-terminal) access row per user: giving a level ends the ones the user had.
 *  - After any change to a user's access: entitlements are invalidated and, if the user lost access, their
 *    streams are stopped (`afterSubscriptionChange`).
 */
export class AccessModuleService implements AccessService {
  readonly levels: LevelCatalog;
  readonly invites: InviteBook;

  constructor(
    private readonly services: Services,
    private readonly log: FastifyBaseLogger,
  ) {
    this.levels = new LevelCatalog({ db: services.db, entitlements: services.entitlements, audit: services.audit, log });
    this.invites = new InviteBook({
      db: services.db,
      settings: services.settings,
      audit: services.audit,
      publicUrl: () => services.config.publicUrl,
    });
  }

  private get db() {
    return this.services.db;
  }

  // ---- Giving and taking access --------------------------------------------------------------------------

  async grantManualSubscription(input: {
    userId: string;
    planId: string;
    currentPeriodEnd?: Date | null;
    note?: string | null;
    actorUserId?: string | null;
    ip?: string;
  }): Promise<SubscriptionSummary> {
    const { userId } = input;
    const user = await this.db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true } });
    if (!user) throw errors.notFound('User');
    const plan = await this.db.query.plans.findFirst({ where: eq(plans.id, input.planId) });
    if (!plan) throw errors.notFound('Access level');
    const now = new Date();
    const periodEnd = input.currentPeriodEnd ?? null;
    if (periodEnd && periodEnd <= now) throw errors.badRequest('currentPeriodEnd must be in the future');

    const { row, ended } = await this.db.transaction(async (tx) => {
      await lockUserAccess(tx, userId);
      const endedIds = await this.endLive(tx, userId, now);
      const [created] = await tx
        .insert(subscriptions)
        .values({
          userId,
          planId: plan.id,
          provider: 'manual',
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          grantedByUserId: input.actorUserId ?? null,
          note: input.note ?? null,
        })
        .returning();
      return { row: created!, ended: endedIds };
    });

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: input.actorUserId ?? null,
      action: 'subscription.grant',
      targetType: 'user',
      targetId: userId,
      ip: input.ip,
      meta: {
        subscriptionId: row.id,
        planId: plan.id,
        currentPeriodEnd: periodEnd?.toISOString() ?? null,
        note: input.note ?? null,
        ...(ended.length ? { endedSubscriptionIds: ended } : {}),
      },
    });
    return serializeSubscription(row, await serializePlan(this.db, plan));
  }

  async revokeSubscriptions(userId: string, opts: { actorUserId?: string | null; ip?: string } = {}): Promise<number> {
    const ended = await this.db.transaction(async (tx) => {
      await lockUserAccess(tx, userId);
      return this.endLive(tx, userId, new Date());
    });
    if (ended.length === 0) return 0;

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: opts.actorUserId ?? null,
      action: 'subscription.revoke',
      targetType: 'user',
      targetId: userId,
      ip: opts.ip,
      meta: { endedSubscriptionIds: ended },
    });
    return ended.length;
  }

  /**
   * Access for an account being created, inside the registration transaction: the invite's level when the
   * person joins with an invite link (404 `invite_invalid` when the link cannot be used), otherwise the default
   * level, if the owner picked one. Returns what was given, or null.
   */
  async grantOnSignup(tx: DbOrTx, userId: string, opts: { inviteCode?: string }): Promise<SignupAccess | null> {
    const now = new Date();
    if (opts.inviteCode) {
      const claimed = await this.invites.claim(tx, opts.inviteCode, now);
      const [row] = await tx
        .insert(subscriptions)
        .values({
          userId,
          planId: claimed.planId,
          provider: 'manual',
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: claimed.currentPeriodEnd,
          inviteId: claimed.inviteId,
          note: claimed.note,
        })
        .returning({ id: subscriptions.id });
      return { subscriptionId: row!.id, planId: claimed.planId, inviteId: claimed.inviteId };
    }
    const level = await tx.query.plans.findFirst({ where: and(eq(plans.isDefault, true), eq(plans.isActive, true)) });
    if (!level) return null;
    const [row] = await tx
      .insert(subscriptions)
      .values({ userId, planId: level.id, provider: 'free', status: 'active', currentPeriodStart: now, note: 'Default level at sign-up' })
      .returning({ id: subscriptions.id });
    return { subscriptionId: row!.id, planId: level.id, inviteId: null };
  }

  async checkInvite(code: string): Promise<void> {
    await this.invites.preview(code);
  }

  /** A signed-in account uses an invite link: its access is replaced by the invite's level. */
  async redeemInvite(userId: string, code: string, actor: Actor): Promise<SubscriptionSummary> {
    const user = await this.db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true, role: true } });
    if (!user) throw errors.notFound('User');
    if (user.role !== 'user') throw errors.conflict('Owners and admins already have full access; this invite link is for someone else');

    const now = new Date();
    const { row, ended, inviteId } = await this.db.transaction(async (tx) => {
      await lockUserAccess(tx, userId);
      const claimed = await this.invites.claim(tx, code, now);
      const endedIds = await this.endLive(tx, userId, now);
      const [created] = await tx
        .insert(subscriptions)
        .values({
          userId,
          planId: claimed.planId,
          provider: 'manual',
          status: 'active',
          currentPeriodStart: now,
          currentPeriodEnd: claimed.currentPeriodEnd,
          inviteId: claimed.inviteId,
          note: claimed.note,
        })
        .returning();
      return { row: created!, ended: endedIds, inviteId: claimed.inviteId };
    });

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: actor.userId,
      action: 'invite.redeem',
      targetType: 'invite',
      targetId: inviteId,
      ip: actor.ip,
      meta: { subscriptionId: row.id, planId: row.planId, ...(ended.length ? { endedSubscriptionIds: ended } : {}) },
    });
    const plan = await this.db.query.plans.findFirst({ where: eq(plans.id, row.planId) });
    return serializeSubscription(row, await serializePlan(this.db, plan!));
  }

  // ---- Jobs ----------------------------------------------------------------------------------------------

  /** Ends access past its end date. Returns how many rows were ended. */
  async expireAccess(): Promise<number> {
    const now = new Date();
    const expired = await this.db
      .update(subscriptions)
      .set({ status: 'canceled', canceledAt: now })
      .where(
        and(
          inArray(subscriptions.status, [...ENTITLED_STATUSES]),
          isNotNull(subscriptions.currentPeriodEnd),
          lte(subscriptions.currentPeriodEnd, now),
        ),
      )
      .returning({ userId: subscriptions.userId });
    if (expired.length) {
      this.log.info({ count: expired.length }, 'ended access past its end date');
      await this.afterSubscriptionChange(expired.map((r) => r.userId));
    }
    return expired.length;
  }

  // ---- Helpers -------------------------------------------------------------------------------------------

  /**
   * Invalidate cached entitlements; when a user no longer has access, stop their streams immediately.
   * Never throws (the access change itself already happened).
   */
  async afterSubscriptionChange(userIds: string[]): Promise<void> {
    for (const userId of new Set(userIds)) {
      this.services.entitlements.invalidate(userId);
      try {
        const entitlements = await this.services.entitlements.getForUser(userId);
        if (!entitlements.active) await this.services.playback.stopUserSessions(userId, 'subscription_ended');
      } catch (err) {
        this.log.error({ err, userId }, 'post-access-change hook failed');
      }
    }
  }

  /** Live (non-terminal) access rows of a user, newest first. */
  liveSubscriptions(db: DbOrTx, userId: string): Promise<SubscriptionRow[]> {
    return db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES])))
      .orderBy(desc(subscriptions.createdAt));
  }

  /** Ends every live access row of the user. Returns the ended ids. */
  private async endLive(db: DbOrTx, userId: string, now: Date): Promise<string[]> {
    const ended = await db
      .update(subscriptions)
      .set({ status: 'canceled', canceledAt: now })
      .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES])))
      .returning({ id: subscriptions.id });
    return ended.map((r) => r.id);
  }
}
