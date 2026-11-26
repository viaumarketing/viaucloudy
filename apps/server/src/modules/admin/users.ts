import { and, count, desc, eq, getTableColumns, ilike, inArray, isNotNull, isNull, not, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import {
  ENTITLED_STATUSES,
  AdminCreateUserRequest,
  AdminIdParams,
  AdminUpdateUserRequest,
  AdminUser,
  AdminUserDetail,
  AdminUserListQuery,
  AdminUserPage,
  OkResponse,
  type AdminSubscriptionRecord,
  type AdminUserSubscription,
} from '@viaucloudy/contracts';
import type { Db } from '../../db/client';
import { devices, episodes, plans, profiles, sessions, subscriptions, titles, users, watchHistory } from '../../db/schema';
import { errors } from '../../lib/errors';
import { hashPassword } from '../../lib/passwords';
import { isUniqueViolation } from '../auth/util';
import { expiredGrant, isEntitledSubscription, isTerminalStatus, TERMINAL_STATUSES } from '../billing/summary';
import { avatarUrl, createDefaultProfile, defaultProfileName } from '../profiles/service';
import { cursorOrderBy, cursorValues, decodeCursor, afterCursor, pageOf, type CursorOrder } from './cursor';
import { actorOf, ADMIN_TAGS, containsPattern, episodeLabel, iso, qualified, SECURED, type AdminActor } from './shared';

type UserRow = typeof users.$inferSelect;
/** Account columns the admin API works with — the password hash is never loaded. */
type AdminUserRow = Omit<UserRow, 'passwordHash'>;
const { passwordHash: _passwordHash, ...userColumns } = getTableColumns(users);

const USERS_ORDER: CursorOrder = {
  scope: 'admin-users',
  dir: 'desc',
  keys: [
    { expr: users.createdAt, cast: 'timestamptz' },
    { expr: users.id, cast: 'uuid' },
  ],
};

/** Number of history entries in the user detail view. */
const RECENT_ACTIVITY_LIMIT = 20;

/** Profiles of the account (correlated subquery on the outer `users` row). */
const profileCountSql = sql<number>`(select count(*) from ${profiles} p where p.user_id = ${qualified(users.id)})`.mapWith(Number);

/** Signed-in devices: not revoked and holding a live (unrevoked, unexpired) session — what GET /devices lists. */
const deviceCountSql = sql<number>`(
  select count(*) from ${devices} d
  where d.user_id = ${qualified(users.id)} and d.revoked_at is null
    and exists (select 1 from ${sessions} s where s.device_id = d.id and s.revoked_at is null and s.expires_at > now())
)`.mapWith(Number);

const listColumns = {
  user: userColumns,
  profileCount: profileCountSql,
  deviceCount: deviceCountSql,
};

type ListRow = { user: AdminUserRow; profileCount: number; deviceCount: number };

/**
 * Current subscription per user — the same row GET /billing/subscription and EntitlementService pick: the newest
 * non-terminal subscription, preferring one that grants access, ignoring manual/free grants past their end date
 * (they are over even before the hourly expiry job marks them canceled).
 */
async function currentSubscriptions(db: Db, userIds: string[]): Promise<Map<string, AdminUserSubscription>> {
  if (userIds.length === 0) return new Map();
  const now = new Date();
  const rows = await db
    .selectDistinctOn([subscriptions.userId], {
      userId: subscriptions.userId,
      id: subscriptions.id,
      planId: plans.id,
      planName: plans.name,
      status: subscriptions.status,
      provider: subscriptions.provider,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(inArray(subscriptions.userId, userIds), notInArray(subscriptions.status, [...TERMINAL_STATUSES]), not(expiredGrant(now))))
    .orderBy(
      subscriptions.userId,
      sql`case when ${inArray(subscriptions.status, [...ENTITLED_STATUSES])} then 0 else 1 end`,
      desc(subscriptions.createdAt),
      desc(subscriptions.id),
    );
  return new Map(
    rows.map((r) => [
      r.userId,
      {
        id: r.id,
        planId: r.planId,
        planName: r.planName,
        status: r.status,
        provider: r.provider,
        currentPeriodEnd: iso(r.currentPeriodEnd),
        cancelAtPeriodEnd: r.cancelAtPeriodEnd,
      },
    ]),
  );
}

function toAdminUser(row: ListRow, subscription: AdminUserSubscription | null): AdminUser {
  const u = row.user;
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: iso(u.lastLoginAt),
    disabled: u.disabledAt !== null,
    disabledAt: iso(u.disabledAt),
    subscription,
    profileCount: row.profileCount,
    deviceCount: row.deviceCount,
  };
}

/** List rows → AdminUser with one extra query for every user's subscription (no N+1). */
async function serializeUsers(db: Db, rows: ListRow[]): Promise<AdminUser[]> {
  const subs = await currentSubscriptions(
    db,
    rows.map((r) => r.user.id),
  );
  return rows.map((r) => toAdminUser(r, subs.get(r.user.id) ?? null));
}

export async function loadAdminUser(db: Db, userId: string): Promise<AdminUser> {
  const [row] = await db.select(listColumns).from(users).where(eq(users.id, userId));
  if (!row) throw errors.notFound('User');
  return (await serializeUsers(db, [row]))[0]!;
}

async function listUsers(db: Db, query: z.infer<typeof AdminUserListQuery>): Promise<AdminUserPage> {
  const filters: SQL[] = [];
  if (query.q) {
    const pattern = containsPattern(query.q);
    filters.push(or(ilike(users.email, pattern), ilike(users.displayName, pattern))!);
  }
  if (query.role) filters.push(eq(users.role, query.role));
  if (query.disabled === 'true') filters.push(isNotNull(users.disabledAt));
  if (query.disabled === 'false') filters.push(isNull(users.disabledAt));

  const after = decodeCursor(USERS_ORDER, query.cursor);
  const [rows, [total]] = await Promise.all([
    db
      .select({ ...listColumns, cursor: cursorValues(USERS_ORDER) })
      .from(users)
      .where(and(...filters, ...(after ? [afterCursor(USERS_ORDER, after)] : [])))
      .orderBy(...cursorOrderBy(USERS_ORDER))
      .limit(query.limit + 1),
    db
      .select({ n: count() })
      .from(users)
      .where(and(...filters)),
  ]);
  const { rows: pageRows, nextCursor } = pageOf(USERS_ORDER, rows, query.limit);
  return { items: await serializeUsers(db, pageRows), nextCursor, total: total?.n ?? 0 };
}

async function loadUserDetail(app: FastifyInstance, userId: string): Promise<AdminUserDetail> {
  const db = app.db;
  const granter = alias(users, 'granter');
  const [userRows, profileRows, deviceRows, subscriptionRows, activityRows, entitlements, activeSessions] = await Promise.all([
    db.select(listColumns).from(users).where(eq(users.id, userId)),
    db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .orderBy(profiles.sortOrder, profiles.createdAt),
    db
      .select({
        device: devices,
        liveSessions: sql<number>`(
          select count(*) from ${sessions} s
          where s.device_id = ${qualified(devices.id)} and s.revoked_at is null and s.expires_at > now()
        )`.mapWith(Number),
      })
      .from(devices)
      .where(eq(devices.userId, userId))
      .orderBy(desc(devices.lastSeenAt), desc(devices.createdAt)),
    db
      .select({ sub: subscriptions, planName: plans.name, granterEmail: granter.email })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .leftJoin(granter, eq(granter.id, subscriptions.grantedByUserId))
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id)),
    db
      .select({
        id: watchHistory.id,
        profileId: watchHistory.profileId,
        profileName: profiles.name,
        titleId: watchHistory.titleId,
        title: titles.title,
        type: titles.type,
        episodeId: watchHistory.episodeId,
        seasonNumber: episodes.seasonNumber,
        episodeNumber: episodes.episodeNumber,
        episodeName: episodes.name,
        watchedMs: watchHistory.watchedMs,
        watchedAt: watchHistory.watchedAt,
      })
      .from(watchHistory)
      .innerJoin(profiles, eq(profiles.id, watchHistory.profileId))
      .innerJoin(titles, eq(titles.id, watchHistory.titleId))
      .leftJoin(episodes, eq(episodes.id, watchHistory.episodeId))
      .where(eq(profiles.userId, userId))
      .orderBy(desc(watchHistory.watchedAt), desc(watchHistory.id))
      .limit(RECENT_ACTIVITY_LIMIT),
    app.services.entitlements.getForUser(userId),
    app.services.playback.activeSessions(userId),
  ]);
  const row = userRows[0];
  if (!row) throw errors.notFound('User');

  const history: AdminSubscriptionRecord[] = subscriptionRows.map(({ sub, planName, granterEmail }) => ({
    id: sub.id,
    planId: sub.planId,
    planName,
    provider: sub.provider,
    status: sub.status,
    stripeSubscriptionId: sub.stripeSubscriptionId,
    currentPeriodStart: iso(sub.currentPeriodStart),
    currentPeriodEnd: iso(sub.currentPeriodEnd),
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    canceledAt: iso(sub.canceledAt),
    trialEnd: iso(sub.trialEnd),
    note: sub.note,
    grantedBy: sub.grantedByUserId && granterEmail ? { id: sub.grantedByUserId, email: granterEmail } : null,
    createdAt: sub.createdAt.toISOString(),
    updatedAt: sub.updatedAt.toISOString(),
  }));
  // Same rule as currentSubscriptions(): history is newest first; prefer the newest entitled row, else the newest
  // live one, skipping terminal rows and expired grants.
  const now = new Date();
  const live = subscriptionRows.filter(
    ({ sub }) => !isTerminalStatus(sub.status) && (sub.provider === 'stripe' || !sub.currentPeriodEnd || sub.currentPeriodEnd > now),
  );
  const currentRow = live.find(({ sub }) => isEntitledSubscription(sub, now)) ?? live[0];
  const current = currentRow ? history.find((h) => h.id === currentRow.sub.id) : undefined;
  const u = row.user;

  return {
    ...toAdminUser(
      row,
      current
        ? {
            id: current.id,
            planId: current.planId,
            planName: current.planName,
            status: current.status,
            provider: current.provider,
            currentPeriodEnd: current.currentPeriodEnd,
            cancelAtPeriodEnd: current.cancelAtPeriodEnd,
          }
        : null,
    ),
    country: u.country,
    emailVerifiedAt: iso(u.emailVerifiedAt),
    stripeCustomerId: u.stripeCustomerId,
    updatedAt: u.updatedAt.toISOString(),
    entitlements: {
      active: entitlements.active,
      planName: entitlements.planName,
      maxStreams: entitlements.maxStreams,
      maxProfiles: entitlements.maxProfiles,
      maxQuality: entitlements.maxQuality,
      downloadsEnabled: entitlements.downloadsEnabled,
      isStaff: entitlements.isStaff,
    },
    profiles: profileRows.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      avatarUrl: avatarUrl(p.avatar),
      isKids: p.isKids,
      maturityLevel: p.maturityLevel,
      hasPin: p.pinHash !== null,
      language: p.language,
      createdAt: p.createdAt.toISOString(),
    })),
    devices: deviceRows.map(({ device: d, liveSessions }) => ({
      id: d.id,
      name: d.name,
      platform: d.platform,
      appVersion: d.appVersion,
      lastSeenAt: d.lastSeenAt.toISOString(),
      lastIp: d.lastIp,
      revokedAt: iso(d.revokedAt),
      liveSessions,
      createdAt: d.createdAt.toISOString(),
    })),
    subscriptions: history,
    recentActivity: activityRows.map((a) => ({
      id: a.id,
      profileId: a.profileId,
      profileName: a.profileName,
      titleId: a.titleId,
      title: a.title,
      type: a.type,
      episodeId: a.episodeId,
      episodeLabel: a.episodeId ? episodeLabel(a.seasonNumber, a.episodeNumber, a.episodeName) : null,
      watchedMs: a.watchedMs,
      watchedAt: a.watchedAt.toISOString(),
    })),
    activeSessions,
  };
}

// ---- permission rules --------------------------------------------------------------------------------------

/**
 * Staff hierarchy: the owner may do anything (except demote/disable/delete themselves); admins manage regular
 * users only. Granting or revoking admin is owner-only.
 */
function assertCanModify(actor: AdminActor, target: AdminUserRow, change: { role?: string; disabled?: boolean }): void {
  const isSelf = actor.userId === target.id;
  if (target.role === 'owner') {
    if (change.role !== undefined) throw errors.forbidden("The owner's role cannot be changed");
    if (change.disabled === true) throw errors.forbidden('The owner account cannot be disabled');
    if (!isSelf) throw errors.forbidden('Only the owner can modify the owner account');
  }
  if (target.role === 'admin' && !isSelf && actor.role !== 'owner') {
    throw errors.forbidden('Only the owner can modify other admins');
  }
  const roleChanges = change.role !== undefined && change.role !== target.role;
  if (roleChanges && (change.role === 'admin' || target.role === 'admin') && actor.role !== 'owner') {
    throw errors.forbidden('Only the owner can grant or revoke admin access');
  }
  if (change.disabled === true && isSelf) throw errors.forbidden('You cannot disable your own account');
}

// ---- side effects ----------------------------------------------------------------------------------------

/** Makes outstanding access tokens of the user re-validate against the database on their next request. */
async function dropCachedSessions(app: FastifyInstance, userId: string): Promise<void> {
  const rows = await app.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId));
  for (const s of rows) app.invalidateSessionCache(s.id);
}

/** Loads the account the request targets (never its password hash). */
async function findTarget(app: FastifyInstance, userId: string): Promise<AdminUserRow> {
  const target = await app.db.query.users.findFirst({ where: eq(users.id, userId), columns: { passwordHash: false } });
  if (!target) throw errors.notFound('User');
  return target;
}

/** The permission check ran against `role`; a concurrent role change in between must not slip through. */
const roleChangedConcurrently = () => errors.conflict('The account was changed by someone else meanwhile; reload and try again');

export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/users',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Accounts (search, newest first)',
        security: SECURED,
        querystring: AdminUserListQuery,
        response: { 200: AdminUserPage },
      },
    },
    async (request) => listUsers(app.db, request.query),
  );

  app.get(
    '/admin/users/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Account detail: profiles, devices, subscription history, recent activity',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: AdminUserDetail },
      },
    },
    async (request) => loadUserDetail(app, request.params.id),
  );

  app.post(
    '/admin/users',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Create an account (optionally with a complimentary plan)',
        security: SECURED,
        body: AdminCreateUserRequest,
        response: { 200: AdminUser },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const body = request.body;
      if (body.role === 'admin' && actor.role !== 'owner') throw errors.forbidden('Only the owner can create admins');
      if (body.planId) {
        const plan = await app.db.query.plans.findFirst({ where: eq(plans.id, body.planId), columns: { id: true } });
        if (!plan) throw errors.notFound('Plan');
      }

      const passwordHash = await hashPassword(body.password);
      let user: Pick<UserRow, 'id' | 'email' | 'role'>;
      try {
        user = await app.db.transaction(async (tx) => {
          const [created] = await tx
            .insert(users)
            .values({ email: body.email, passwordHash, displayName: body.displayName ?? null, role: body.role })
            .returning({ id: users.id, email: users.email, role: users.role });
          await createDefaultProfile(tx, created!.id, defaultProfileName(body.displayName, body.email));
          return created!;
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw errors.conflict('An account with this email already exists');
        throw err;
      }

      if (body.planId) {
        try {
          await app.services.billing.grantManualSubscription({
            userId: user.id,
            planId: body.planId,
            actorUserId: actor.userId,
            note: 'Granted when the account was created by an admin',
            ip: actor.ip,
          });
        } catch (err) {
          // Keep "create user with plan" atomic from the admin's point of view.
          await app.db.delete(users).where(eq(users.id, user.id));
          throw err;
        }
      }

      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.user.create',
        targetType: 'user',
        targetId: user.id,
        ip: actor.ip,
        meta: { email: user.email, role: user.role, planId: body.planId ?? null },
      });
      return loadAdminUser(app.db, user.id);
    },
  );

  app.patch(
    '/admin/users/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Change role (owner only for admin), disable/enable, rename',
        security: SECURED,
        params: AdminIdParams,
        body: AdminUpdateUserRequest,
        response: { 200: AdminUser },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const body = request.body;
      const target = await findTarget(app, request.params.id);
      assertCanModify(actor, target, { role: body.role, disabled: body.disabled });

      const patch: Partial<typeof users.$inferInsert> = {};
      const changes: Record<string, unknown> = {};
      if (body.displayName !== undefined && body.displayName !== target.displayName) {
        patch.displayName = body.displayName;
        changes.displayName = { from: target.displayName, to: body.displayName };
      }
      if (body.role !== undefined && body.role !== target.role) {
        patch.role = body.role;
        changes.role = { from: target.role, to: body.role };
      }
      const wasDisabled = target.disabledAt !== null;
      if (body.disabled !== undefined && body.disabled !== wasDisabled) {
        patch.disabledAt = body.disabled ? new Date() : null;
        changes.disabled = body.disabled;
      }
      if (Object.keys(patch).length === 0) return loadAdminUser(app.db, target.id);
      const disabling = patch.disabledAt instanceof Date;

      // The account change and (when disabling) the revocation of every session commit together.
      const revokedSessionIds = await app.db.transaction(async (tx) => {
        const updated = await tx
          .update(users)
          .set(patch)
          .where(and(eq(users.id, target.id), eq(users.role, target.role)))
          .returning({ id: users.id });
        if (updated.length === 0) throw roleChangedConcurrently();
        if (!disabling) return [];
        const revoked = await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(and(eq(sessions.userId, target.id), isNull(sessions.revokedAt)))
          .returning({ id: sessions.id });
        return revoked.map((r) => r.id);
      });

      // Role and enabled state feed both the auth plugin's session cache (tokens minted with an old role are
      // refused, so clients refresh and pick up the new one) and the entitlement cache (staff are always entitled).
      if (patch.role !== undefined || 'disabledAt' in patch) {
        app.services.entitlements.invalidate(target.id);
        await dropCachedSessions(app, target.id);
      }
      if (disabling) {
        // Disabled accounts lose access immediately: refresh tokens are dead (sessions revoked above), access
        // tokens are rejected on their next request (cache dropped) and running streams are stopped.
        try {
          await app.services.playback.stopUserSessions(target.id, 'account_disabled');
        } catch (err) {
          app.log.warn({ err, userId: target.id }, 'failed to stop the streams of a disabled user');
        }
      }

      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.user.update',
        targetType: 'user',
        targetId: target.id,
        ip: actor.ip,
        meta: { email: target.email, changes, ...(disabling ? { revokedSessions: revokedSessionIds.length } : {}) },
      });
      return loadAdminUser(app.db, target.id);
    },
  );

  app.delete(
    '/admin/users/:id',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Delete an account (ends its subscriptions first; the owner cannot be deleted)',
        security: SECURED,
        params: AdminIdParams,
        response: { 200: OkResponse },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const target = await findTarget(app, request.params.id);
      if (target.role === 'owner') throw errors.forbidden('The owner account cannot be deleted');
      if (target.id === actor.userId) throw errors.forbidden('You cannot delete your own account');
      if (target.role === 'admin' && actor.role !== 'owner') throw errors.forbidden('Only the owner can delete admins');

      // Stop billing first: if Stripe cannot be reached the account is kept (and the admin can retry).
      await app.services.billing.revokeSubscriptions(target.id, { actorUserId: actor.userId, ip: actor.ip });
      try {
        await app.services.playback.stopUserSessions(target.id, 'account_deleted');
      } catch (err) {
        app.log.warn({ err, userId: target.id }, 'failed to stop the streams of a deleted user');
      }
      const sessionRows = await app.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, target.id));
      // Guarded by the role the permission check saw (a concurrent promotion to admin is not deletable by admins).
      const deleted = await app.db
        .delete(users)
        .where(and(eq(users.id, target.id), eq(users.role, target.role)))
        .returning({ id: users.id });
      if (deleted.length === 0) throw roleChangedConcurrently();
      for (const s of sessionRows) app.invalidateSessionCache(s.id);
      app.services.entitlements.invalidate(target.id);

      await app.services.audit.record({
        actorUserId: actor.userId,
        action: 'admin.user.delete',
        targetType: 'user',
        targetId: target.id,
        ip: actor.ip,
        meta: { email: target.email, role: target.role },
      });
      return { ok: true as const };
    },
  );
};
