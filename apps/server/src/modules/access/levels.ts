import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { ErrorCodes, type AdminPlan, type CreatePlanRequest, type UpdatePlanRequest } from '@vyntrix/contracts';
import type { Db } from '../../db/client';
import { libraries, planLibraries, plans, subscriptions } from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import type { AuditService } from '../../services/audit';
import type { EntitlementService } from '../../services/entitlements';
import { DEFAULT_LEVELS } from './defaults';
import { serializeAdminPlans } from './summary';

type PlanRow = typeof plans.$inferSelect;

export interface Actor {
  userId: string | null;
  ip?: string;
}

/** Postgres error code of a (possibly drizzle-wrapped) query error. */
export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Name of the unique constraint a (possibly drizzle-wrapped) unique violation hit. */
function pgConstraint(err: unknown): string | undefined {
  const e = err as { constraint?: unknown; cause?: { constraint?: unknown } } | null;
  const name = e?.constraint ?? e?.cause?.constraint;
  return typeof name === 'string' ? name : undefined;
}

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

/** Access levels (stored as `plans`): admin CRUD, the default level and first-start seeding. */
export class LevelCatalog {
  constructor(
    private readonly deps: {
      db: Db;
      entitlements: EntitlementService;
      audit: AuditService;
      log: FastifyBaseLogger;
    },
  ) {}

  private get db() {
    return this.deps.db;
  }

  /** Every level (incl. inactive) for the admin dashboard. */
  async listAll(): Promise<AdminPlan[]> {
    const rows = await this.db.select().from(plans).orderBy(asc(plans.sortOrder), asc(plans.name));
    return serializeAdminPlans(this.db, rows);
  }

  async getAdmin(id: string): Promise<AdminPlan> {
    const row = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!row) throw errors.notFound('Access level');
    return (await serializeAdminPlans(this.db, [row]))[0]!;
  }

  /** The level new self-registered accounts get, or null when the owner picked none. */
  async defaultLevel(): Promise<PlanRow | null> {
    const row = await this.db.query.plans.findFirst({ where: and(eq(plans.isDefault, true), eq(plans.isActive, true)) });
    return row ?? null;
  }

  /** Seeds the default levels when no level exists yet (first start). Returns how many were created. */
  async ensureDefaults(): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(plans);
    if (Number(row?.n ?? 0) > 0) return 0;
    const inserted = await this.db
      .insert(plans)
      .values([...DEFAULT_LEVELS])
      .onConflictDoNothing({ target: plans.slug })
      .returning({ id: plans.id });
    return inserted.length;
  }

  async create(input: CreatePlanRequest, actor: Actor): Promise<AdminPlan> {
    const libraryIds = [...new Set(input.libraryIds)];
    if (input.restrictLibraries && libraryIds.length === 0) {
      throw errors.badRequest('Select at least one library for a level restricted to specific libraries');
    }
    if (input.isDefault && !input.isActive) throw errors.badRequest('An inactive level cannot be the default');
    await this.assertLibrariesExist(libraryIds);

    let row: PlanRow;
    try {
      row = await this.db.transaction(async (tx) => {
        if (input.isDefault) await tx.update(plans).set({ isDefault: false }).where(eq(plans.isDefault, true));
        const [plan] = await tx
          .insert(plans)
          .values({
            slug: input.slug,
            name: input.name,
            description: input.description,
            maxStreams: input.maxStreams,
            maxProfiles: input.maxProfiles,
            maxQuality: input.maxQuality,
            downloadsEnabled: input.downloadsEnabled,
            maxDownloadDevices: input.maxDownloadDevices,
            restrictLibraries: input.restrictLibraries,
            isActive: input.isActive,
            isDefault: input.isDefault,
            sortOrder: input.sortOrder,
          })
          .returning();
        if (libraryIds.length) await tx.insert(planLibraries).values(libraryIds.map((libraryId) => ({ planId: plan!.id, libraryId })));
        return plan!;
      });
    } catch (err) {
      throw this.mapWriteError(err, input.slug);
    }

    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'plan.create',
      targetType: 'plan',
      targetId: row.id,
      ip: actor.ip,
      meta: { slug: row.slug, name: row.name, isDefault: row.isDefault },
    });
    return this.getAdmin(row.id);
  }

  async update(id: string, patch: UpdatePlanRequest, actor: Actor): Promise<AdminPlan> {
    const existing = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!existing) throw errors.notFound('Access level');

    const libraryIds = patch.libraryIds ? [...new Set(patch.libraryIds)] : undefined;
    const restrict = patch.restrictLibraries ?? existing.restrictLibraries;
    if (restrict) {
      const effective =
        libraryIds ??
        (await this.db.select({ id: planLibraries.libraryId }).from(planLibraries).where(eq(planLibraries.planId, id))).map((r) => r.id);
      if (effective.length === 0) throw errors.badRequest('Select at least one library for a level restricted to specific libraries');
    }
    if (libraryIds) await this.assertLibrariesExist(libraryIds);

    const { libraryIds: _ignored, ...fields } = patch;
    const values = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<
      typeof plans.$inferInsert
    >;
    const active = values.isActive ?? existing.isActive;
    if (values.isDefault && !active) throw errors.badRequest('An inactive level cannot be the default');
    // Deactivating the default level: new accounts get no level until the owner picks another default.
    if (!active && existing.isDefault && values.isDefault === undefined) values.isDefault = false;

    try {
      await this.db.transaction(async (tx) => {
        if (values.isDefault) {
          await tx.update(plans).set({ isDefault: false }).where(and(eq(plans.isDefault, true), ne(plans.id, id)));
        }
        if (Object.keys(values).length) await tx.update(plans).set(values).where(eq(plans.id, id));
        if (libraryIds) {
          await tx.delete(planLibraries).where(eq(planLibraries.planId, id));
          if (libraryIds.length) await tx.insert(planLibraries).values(libraryIds.map((libraryId) => ({ planId: id, libraryId })));
        }
      });
    } catch (err) {
      throw this.mapWriteError(err, patch.slug);
    }

    // Limits / libraries may have changed for every account on this level.
    this.deps.entitlements.invalidate();
    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'plan.update',
      targetType: 'plan',
      targetId: id,
      ip: actor.ip,
      meta: { changes: Object.keys(patch) },
    });
    return this.getAdmin(id);
  }

  /** Deletes a level no account ever had. Levels with (past or present) accounts → 409, deactivate instead. */
  async remove(id: string, actor: Actor): Promise<void> {
    const existing = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!existing) throw errors.notFound('Access level');
    const [usage] = await this.db.select({ n: count() }).from(subscriptions).where(eq(subscriptions.planId, id));
    const subscriptionCount = Number(usage?.n ?? 0);
    const inUse = () =>
      new AppError(409, ErrorCodes.conflict, 'Accounts have (or had) this level. Deactivate it instead of deleting it.', {
        subscriptionCount,
      });
    if (subscriptionCount > 0) throw inUse();
    try {
      // Its invite links go with it (ON DELETE CASCADE).
      await this.db.delete(plans).where(eq(plans.id, id));
    } catch (err) {
      // Access was given between the check and the delete (FK is ON DELETE RESTRICT).
      if (pgErrorCode(err) === FOREIGN_KEY_VIOLATION) throw inUse();
      throw err;
    }
    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'plan.delete',
      targetType: 'plan',
      targetId: id,
      ip: actor.ip,
      meta: { slug: existing.slug, name: existing.name },
    });
  }

  private mapWriteError(err: unknown, slug: string | undefined): unknown {
    if (pgErrorCode(err) !== UNIQUE_VIOLATION) return err;
    // Two admins made a level the default at the same moment.
    if (pgConstraint(err) === 'plans_default_uq') return errors.conflict('Another level was made the default meanwhile; reload and try again');
    return errors.conflict(`A level with the slug "${slug}" already exists`);
  }

  private async assertLibrariesExist(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const found = await this.db.select({ id: libraries.id }).from(libraries).where(inArray(libraries.id, ids));
    if (found.length !== ids.length) {
      const known = new Set(found.map((f) => f.id));
      throw errors.badRequest('Unknown library', { unknownLibraryIds: ids.filter((i) => !known.has(i)) });
    }
  }
}
