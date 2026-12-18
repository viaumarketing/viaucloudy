import { and, desc, eq, sql } from 'drizzle-orm';
import {
  ErrorCodes,
  type AdminInvite,
  type CreateInviteRequest,
  type CreatedInvite,
  type InvitePreview,
  type InviteStatus,
} from '@vyntrix/contracts';
import type { Db, DbOrTx } from '../../db/client';
import { invites, plans, users } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import type { AuditService } from '../../services/audit';
import type { SettingsService } from '../../services/settings';
import type { Actor } from './levels';

type InviteRow = typeof invites.$inferSelect;

const DAY_MS = 86_400_000;

/** 404 `invite_invalid`: one answer for unknown, revoked, expired and used-up links (no oracle). */
export const inviteInvalid = () =>
  new AppError(404, ErrorCodes.inviteInvalid, 'This invite link does not work any more. Ask the server owner for a new one.');

export function inviteStatus(row: Pick<InviteRow, 'revokedAt' | 'expiresAt' | 'uses' | 'maxUses'>, now = new Date()): InviteStatus {
  if (row.revokedAt) return 'revoked';
  if (row.expiresAt && row.expiresAt <= now) return 'expired';
  if (row.uses >= row.maxUses) return 'used_up';
  return 'active';
}

/** What a used invite gives the new or existing account. */
export interface ClaimedInvite {
  inviteId: string;
  planId: string;
  /** When the access ends; null = no end date. */
  currentPeriodEnd: Date | null;
  note: string | null;
}

/**
 * Invite links (`${publicUrl}/invite/<code>`). The code is 128 random bits, returned once when the link is made;
 * only its SHA-256 hash is stored, so a database backup cannot be used to join.
 */
export class InviteBook {
  constructor(
    private readonly deps: {
      db: Db;
      settings: SettingsService;
      audit: AuditService;
      publicUrl: () => string;
    },
  ) {}

  private get db() {
    return this.deps.db;
  }

  async list(): Promise<AdminInvite[]> {
    const rows = await this.db
      .select({ invite: invites, planName: plans.name, creator: { id: users.id, email: users.email } })
      .from(invites)
      .innerJoin(plans, eq(plans.id, invites.planId))
      .leftJoin(users, eq(users.id, invites.createdByUserId))
      .orderBy(desc(invites.createdAt))
      .limit(500);
    const now = new Date();
    return rows.map((r) => serializeInvite(r.invite, r.planName, r.creator?.id ? r.creator : null, now));
  }

  async create(input: CreateInviteRequest, actor: Actor): Promise<CreatedInvite> {
    const plan = await this.db.query.plans.findFirst({ where: eq(plans.id, input.planId) });
    if (!plan) throw errors.notFound('Access level');
    if (!plan.isActive) throw errors.badRequest('This access level is inactive; activate it before inviting people to it');

    const code = randomToken(16);
    const now = new Date();
    const [row] = await this.db
      .insert(invites)
      .values({
        codeHash: sha256(code),
        planId: plan.id,
        note: input.note,
        maxUses: input.maxUses,
        accessDays: input.accessDays,
        expiresAt: input.expiresInDays === null ? null : new Date(now.getTime() + input.expiresInDays * DAY_MS),
        createdByUserId: actor.userId,
      })
      .returning();
    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'invite.create',
      targetType: 'invite',
      targetId: row!.id,
      ip: actor.ip,
      meta: { planId: plan.id, maxUses: input.maxUses, expiresInDays: input.expiresInDays, accessDays: input.accessDays },
    });
    const creator = actor.userId
      ? ((await this.db.query.users.findFirst({ where: eq(users.id, actor.userId), columns: { id: true, email: true } })) ?? null)
      : null;
    return {
      invite: serializeInvite(row!, plan.name, creator, now),
      code,
      url: `${this.deps.publicUrl()}/invite/${code}`,
    };
  }

  /** Stops a link from working (accounts that already joined keep their access). */
  async revoke(id: string, actor: Actor): Promise<void> {
    const [row] = await this.db
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(and(eq(invites.id, id), sql`${invites.revokedAt} is null`))
      .returning({ id: invites.id });
    if (!row) {
      const exists = await this.db.query.invites.findFirst({ where: eq(invites.id, id), columns: { id: true } });
      if (!exists) throw errors.notFound('Invite');
      return; // already revoked
    }
    await this.deps.audit.record({ actorUserId: actor.userId, action: 'invite.revoke', targetType: 'invite', targetId: id, ip: actor.ip });
  }

  /** Public preview for the invite page. 404 `invite_invalid` unless the link can be used now. */
  async preview(code: string): Promise<InvitePreview> {
    const [row] = await this.db
      .select({ invite: invites, planName: plans.name, planActive: plans.isActive })
      .from(invites)
      .innerJoin(plans, eq(plans.id, invites.planId))
      .where(eq(invites.codeHash, sha256(code)));
    if (!row || !row.planActive || inviteStatus(row.invite) !== 'active') throw inviteInvalid();
    return {
      serverName: await this.deps.settings.get('server.name'),
      planName: row.planName,
      accessDays: row.invite.accessDays,
      expiresAt: row.invite.expiresAt?.toISOString() ?? null,
    };
  }

  /**
   * Uses one seat of an invite inside the caller's transaction (row lock, so two people can never take the last
   * seat). Throws 404 `invite_invalid` when the link cannot be used.
   */
  async claim(tx: DbOrTx, code: string, now = new Date()): Promise<ClaimedInvite> {
    const [row] = await tx
      .select({ invite: invites, planActive: plans.isActive })
      .from(invites)
      .innerJoin(plans, eq(plans.id, invites.planId))
      .where(eq(invites.codeHash, sha256(code)))
      .for('update', { of: invites });
    if (!row || !row.planActive || inviteStatus(row.invite, now) !== 'active') throw inviteInvalid();
    await tx
      .update(invites)
      .set({ uses: sql`${invites.uses} + 1` })
      .where(eq(invites.id, row.invite.id));
    const { invite } = row;
    return {
      inviteId: invite.id,
      planId: invite.planId,
      currentPeriodEnd: invite.accessDays ? new Date(now.getTime() + invite.accessDays * DAY_MS) : null,
      note: invite.note ? `Joined with the invite link “${invite.note}”` : 'Joined with an invite link',
    };
  }
}

function serializeInvite(row: InviteRow, planName: string, creator: { id: string; email: string } | null, now: Date): AdminInvite {
  return {
    id: row.id,
    note: row.note,
    planId: row.planId,
    planName,
    accessDays: row.accessDays,
    maxUses: row.maxUses,
    uses: row.uses,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    status: inviteStatus(row, now),
    createdBy: creator,
    createdAt: row.createdAt.toISOString(),
  };
}
