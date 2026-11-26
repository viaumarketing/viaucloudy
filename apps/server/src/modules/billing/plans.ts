import { asc, count, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { ErrorCodes, type AdminPlan, type CreatePlanRequest, type Plan, type UpdatePlanRequest } from '@viaucloudy/contracts';
import type { Db } from '../../db/client';
import { libraries, planLibraries, plans, subscriptions } from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import type { AuditService } from '../../services/audit';
import type { EntitlementService } from '../../services/entitlements';
import type { SettingsService } from '../../services/settings';
import { DEFAULT_PLANS } from './defaults';
import type { StripeGateway } from './gateway';
import { serializeAdminPlans, serializePlans } from './summary';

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

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Plan catalog: public listing, admin CRUD, default seeding and the lazy Stripe Product/Price sync.
 *
 * Stripe linkage rules:
 *  - A paid plan gets a Stripe Product (once) and a Price for its current amount/currency/interval.
 *  - Prices are immutable at Stripe, so changing amount/currency/interval clears `stripePriceId` (a new Price
 *    is created right away when Stripe is configured, otherwise lazily at the next checkout) and archives the
 *    old Price. Existing subscribers stay on their old Price; webhooks still map them via the Product id.
 *  - Stripe failures during admin edits never lose the edit: the plan is saved and synced lazily later.
 */
export class PlanCatalog {
  /** Single-flight Stripe sync per plan, so concurrent checkouts don't create duplicate Prices. */
  private readonly syncing = new Map<string, Promise<string>>();

  constructor(
    private readonly deps: {
      db: Db;
      settings: SettingsService;
      entitlements: EntitlementService;
      audit: AuditService;
      log: FastifyBaseLogger;
      /** Configured Stripe gateway or null. */
      gateway: () => Promise<StripeGateway | null>;
    },
  ) {}

  private get db() {
    return this.deps.db;
  }

  /** Purchasable plans for the pricing page. */
  async listActive(): Promise<Plan[]> {
    const rows = await this.db
      .select()
      .from(plans)
      .where(eq(plans.isActive, true))
      .orderBy(asc(plans.sortOrder), asc(plans.priceCents), asc(plans.name));
    return serializePlans(this.db, rows);
  }

  /** Every plan (incl. inactive) for the admin dashboard. */
  async listAll(): Promise<AdminPlan[]> {
    const rows = await this.db.select().from(plans).orderBy(asc(plans.sortOrder), asc(plans.priceCents), asc(plans.name));
    return serializeAdminPlans(this.db, rows);
  }

  async getAdmin(id: string): Promise<AdminPlan> {
    const row = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!row) throw errors.notFound('Plan');
    return (await serializeAdminPlans(this.db, [row]))[0]!;
  }

  /** Seeds the default packages when no plan exists yet (first start). Returns how many were created. */
  async ensureDefaults(): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(plans);
    if (Number(row?.n ?? 0) > 0) return 0;
    const currency = await this.deps.settings.get('billing.currency');
    const inserted = await this.db
      .insert(plans)
      .values(DEFAULT_PLANS.map((p) => ({ ...p, currency: currency.toLowerCase() })))
      .onConflictDoNothing({ target: plans.slug })
      .returning({ id: plans.id });
    return inserted.length;
  }

  async create(input: CreatePlanRequest, actor: Actor): Promise<AdminPlan> {
    const libraryIds = [...new Set(input.libraryIds)];
    if (input.restrictLibraries && libraryIds.length === 0) {
      throw errors.badRequest('Select at least one library for a plan restricted to specific libraries');
    }
    await this.assertLibrariesExist(libraryIds);
    const currency = (input.currency ?? (await this.deps.settings.get('billing.currency'))).toLowerCase();

    let row: PlanRow;
    try {
      row = await this.db.transaction(async (tx) => {
        const [plan] = await tx
          .insert(plans)
          .values({
            slug: input.slug,
            name: input.name,
            description: input.description,
            priceCents: input.priceCents,
            currency,
            interval: input.interval,
            trialDays: input.trialDays,
            maxStreams: input.maxStreams,
            maxProfiles: input.maxProfiles,
            maxQuality: input.maxQuality,
            downloadsEnabled: input.downloadsEnabled,
            maxDownloadDevices: input.maxDownloadDevices,
            restrictLibraries: input.restrictLibraries,
            features: input.features,
            isActive: input.isActive,
            isFeatured: input.isFeatured,
            sortOrder: input.sortOrder,
          })
          .returning();
        if (libraryIds.length) await tx.insert(planLibraries).values(libraryIds.map((libraryId) => ({ planId: plan!.id, libraryId })));
        return plan!;
      });
    } catch (err) {
      if (pgErrorCode(err) === UNIQUE_VIOLATION) throw errors.conflict(`A plan with the slug "${input.slug}" already exists`);
      throw err;
    }

    if (row.isActive && row.priceCents > 0) {
      const gateway = await this.deps.gateway();
      if (gateway) await this.trySync(`create plan ${row.slug}`, () => this.ensureStripePrice(row, gateway));
    }
    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'plan.create',
      targetType: 'plan',
      targetId: row.id,
      ip: actor.ip,
      meta: { slug: row.slug, priceCents: row.priceCents, currency: row.currency, interval: row.interval },
    });
    return this.getAdmin(row.id);
  }

  async update(id: string, patch: UpdatePlanRequest, actor: Actor): Promise<AdminPlan> {
    const existing = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!existing) throw errors.notFound('Plan');

    const libraryIds = patch.libraryIds ? [...new Set(patch.libraryIds)] : undefined;
    const restrict = patch.restrictLibraries ?? existing.restrictLibraries;
    if (restrict) {
      const effective =
        libraryIds ??
        (await this.db.select({ id: planLibraries.libraryId }).from(planLibraries).where(eq(planLibraries.planId, id))).map((r) => r.id);
      if (effective.length === 0) throw errors.badRequest('Select at least one library for a plan restricted to specific libraries');
    }
    if (libraryIds) await this.assertLibrariesExist(libraryIds);

    const { libraryIds: _ignored, ...fields } = patch;
    const values = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<
      typeof plans.$inferInsert
    >;
    if (values.currency) values.currency = values.currency.toLowerCase();

    const priceChanged =
      (values.priceCents !== undefined && values.priceCents !== existing.priceCents) ||
      (values.currency !== undefined && values.currency !== existing.currency) ||
      (values.interval !== undefined && values.interval !== existing.interval);
    // Stripe Prices are immutable: forget the old one so no checkout can ever charge the outdated amount.
    const retiredPriceId = priceChanged ? existing.stripePriceId : null;
    if (retiredPriceId) values.stripePriceId = null;

    let row: PlanRow;
    try {
      row = await this.db.transaction(async (tx) => {
        const [updated] = Object.keys(values).length
          ? await tx.update(plans).set(values).where(eq(plans.id, id)).returning()
          : [existing];
        if (libraryIds) {
          await tx.delete(planLibraries).where(eq(planLibraries.planId, id));
          if (libraryIds.length) await tx.insert(planLibraries).values(libraryIds.map((libraryId) => ({ planId: id, libraryId })));
        }
        return updated!;
      });
    } catch (err) {
      if (pgErrorCode(err) === UNIQUE_VIOLATION) throw errors.conflict(`A plan with the slug "${patch.slug}" already exists`);
      throw err;
    }

    const gateway = await this.deps.gateway();
    if (gateway) {
      if (retiredPriceId) await this.trySync(`archive price ${retiredPriceId}`, () => gateway.archivePrice(retiredPriceId));
      const productChanges: { name?: string; description?: string | null; active?: boolean } = {};
      if (row.name !== existing.name) productChanges.name = row.name;
      if (row.description !== existing.description) productChanges.description = row.description;
      if (row.isActive !== existing.isActive) productChanges.active = row.isActive;
      if (row.stripeProductId && Object.keys(productChanges).length) {
        const productId = row.stripeProductId;
        await this.trySync(`update product ${productId}`, () => gateway.updateProduct(productId, productChanges));
      }
      if (row.isActive && row.priceCents > 0 && !row.stripePriceId) {
        await this.trySync(`sync plan ${row.slug}`, () => this.ensureStripePrice(row, gateway));
      }
    } else if (retiredPriceId) {
      this.deps.log.warn({ planId: id, priceId: retiredPriceId }, 'plan price changed while Stripe is not configured; archive the old Stripe price manually');
    }

    // Limits / libraries may have changed for every subscriber of this plan.
    this.deps.entitlements.invalidate();
    await this.deps.audit.record({
      actorUserId: actor.userId,
      action: 'plan.update',
      targetType: 'plan',
      targetId: id,
      ip: actor.ip,
      meta: { changes: Object.keys(patch), ...(retiredPriceId ? { retiredStripePriceId: retiredPriceId } : {}) },
    });
    return this.getAdmin(id);
  }

  /** Deletes a plan that never had subscribers. Plans with (past or present) subscribers → 409, deactivate instead. */
  async remove(id: string, actor: Actor): Promise<void> {
    const existing = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!existing) throw errors.notFound('Plan');
    const [usage] = await this.db.select({ n: count() }).from(subscriptions).where(eq(subscriptions.planId, id));
    const subscriptionCount = Number(usage?.n ?? 0);
    const inUse = () =>
      new AppError(409, ErrorCodes.conflict, 'This plan has subscribers. Deactivate it instead of deleting it.', { subscriptionCount });
    if (subscriptionCount > 0) throw inUse();
    try {
      await this.db.delete(plans).where(eq(plans.id, id));
    } catch (err) {
      // A subscription was created between the check and the delete (FK is ON DELETE RESTRICT).
      if (pgErrorCode(err) === FOREIGN_KEY_VIOLATION) throw inUse();
      throw err;
    }

    const gateway = await this.deps.gateway();
    if (gateway) {
      const { stripePriceId, stripeProductId } = existing;
      if (stripePriceId) await this.trySync(`archive price ${stripePriceId}`, () => gateway.archivePrice(stripePriceId));
      if (stripeProductId) await this.trySync(`archive product ${stripeProductId}`, () => gateway.updateProduct(stripeProductId, { active: false }));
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

  /**
   * Returns the Stripe Price id for a paid plan, creating the Product/Price on first use. Throws gateway
   * errors as-is (callers decide whether that is fatal).
   */
  async ensureStripePrice(plan: Pick<PlanRow, 'id' | 'stripePriceId' | 'priceCents'>, gateway: StripeGateway): Promise<string> {
    if (plan.stripePriceId) return plan.stripePriceId;
    if (plan.priceCents <= 0) throw new Error('Free plans are not sold through Stripe');
    const inflight = this.syncing.get(plan.id);
    if (inflight) return inflight;
    const run = (async () => {
      // Re-read: another request may have synced the plan, or an admin changed the price meanwhile.
      const fresh = await this.db.query.plans.findFirst({ where: eq(plans.id, plan.id) });
      if (!fresh) throw errors.notFound('Plan');
      if (fresh.stripePriceId) return fresh.stripePriceId;
      let productId = fresh.stripeProductId;
      if (!productId) {
        productId = (
          await gateway.createProduct({ name: fresh.name, description: fresh.description, metadata: { planId: fresh.id, slug: fresh.slug } })
        ).id;
        await this.db.update(plans).set({ stripeProductId: productId }).where(eq(plans.id, fresh.id));
      }
      const price = await gateway.createPrice({
        productId,
        unitAmount: fresh.priceCents,
        currency: fresh.currency,
        interval: fresh.interval,
        metadata: { planId: fresh.id, slug: fresh.slug },
      });
      await this.db.update(plans).set({ stripePriceId: price.id }).where(eq(plans.id, fresh.id));
      this.deps.log.info({ planId: fresh.id, productId, priceId: price.id }, 'synced plan to Stripe');
      return price.id;
    })().finally(() => this.syncing.delete(plan.id));
    this.syncing.set(plan.id, run);
    return run;
  }

  /** Forget a plan's Stripe linkage (e.g. the Stripe account/keys changed and the ids no longer exist). */
  async resetStripeLinkage(planId: string): Promise<void> {
    await this.db.update(plans).set({ stripeProductId: null, stripePriceId: null }).where(eq(plans.id, planId));
  }

  private async assertLibrariesExist(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const found = await this.db.select({ id: libraries.id }).from(libraries).where(inArray(libraries.id, ids));
    if (found.length !== ids.length) {
      const known = new Set(found.map((f) => f.id));
      throw errors.badRequest('Unknown library', { unknownLibraryIds: ids.filter((i) => !known.has(i)) });
    }
  }

  /** Best-effort Stripe call during admin edits: logged, never fails the request. */
  private async trySync(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.deps.log.warn({ err }, `Stripe sync failed (${what}); will retry lazily`);
    }
  }
}
