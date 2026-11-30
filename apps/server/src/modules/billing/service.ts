import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, notExists, notInArray, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  ENTITLED_STATUSES,
  ErrorCodes,
  Id,
  type BillingInvoice,
  type BillingRedirect,
  type SubscriptionSummary,
  type WebhookAck,
} from '@viaucloudy/contracts';
import type { DbOrTx } from '../../db/client';
import { plans, stripeEvents, subscriptions, trialPaymentFingerprints, users } from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import type { Services } from '../../services';
import type { AuditEntry } from '../../services/audit';
import type { BillingService } from '../../services/types';
import { invoiceSubscriptionId, normalizeSubscription, type GatewaySubscription, type StripeEvent, type StripeGateway } from './gateway';
import { PlanCatalog, type Actor } from './plans';
import { isStripeNotFound, StripeApiGateway } from './stripe-gateway';
import {
  getCurrentSubscriptionRow,
  getSubscriptionSummary,
  isEntitledSubscription,
  isTerminalStatus,
  serializePlan,
  serializeSubscription,
  TERMINAL_STATUSES,
} from './summary';

type SubscriptionRow = typeof subscriptions.$inferSelect;
type PlanRow = typeof plans.$inferSelect;
type UserRow = typeof users.$inferSelect;

/** Builds the gateway for a Stripe secret key. Tests swap this for one returning a FakeStripeGateway. */
export type GatewayFactory = (secretKey: string) => StripeGateway;

const defaultGatewayFactory: GatewayFactory = (key) => new StripeApiGateway(key, { appVersion: process.env.APP_VERSION?.trim() || undefined });

/** Background jobs owned by the billing module. */
export const BILLING_JOBS = {
  /** Ends manual/free grants whose `currentPeriodEnd` has passed. */
  expireGrants: 'billing.expire-grants',
  /** Re-reads live Stripe subscriptions (safety net when the NAS was offline while Stripe sent webhooks). */
  reconcile: 'billing.reconcile',
} as const;

/**
 * `subscriptions.note` of a Stripe mirror the reconcile job ended because Stripe no longer knows the
 * subscription (typically after switching from test to live keys). Such rows are re-checked for a while so a
 * temporarily wrong key does not end real subscriptions for good.
 */
export const MISSING_AT_STRIPE_NOTE = 'Ended by ViauCloudy: subscription not found at Stripe with the configured keys';
const MISSING_RECHECK_MS = 35 * 86_400_000;

/** syncCustomerEmail(): Stripe updates per call while the stored address keeps changing underneath it. */
const EMAIL_SYNC_MAX_ROUNDS = 3;

const isUuid = (v: unknown): v is string => typeof v === 'string' && Id.safeParse(v).success;

const notConfigured = () =>
  new AppError(503, ErrorCodes.billingNotConfigured, 'Online payments are not configured on this server yet');

/**
 * Serializes subscription writes of one user until the surrounding transaction ends (advisory lock, so other
 * modules' writes to the users row are never blocked). Prevents e.g. two concurrent free checkouts or admin
 * grants from both creating a "current" subscription.
 */
async function lockUserBilling(tx: DbOrTx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`billing:user:${userId}`}, 0))`);
}

/** What a webhook event asks us to sync: one Stripe subscription (+ hints from the event). */
interface WebhookTarget {
  subscriptionId: string;
  hint: { userId?: string | null; planId?: string | null };
  /** Terminal snapshot that is applied as-is (customer.subscription.deleted); otherwise Stripe is re-read. */
  snapshot?: GatewaySubscription;
  /** checkout.session.completed: flag a second paid subscription (two Checkout tabs completed). */
  detectDuplicates?: boolean;
}

interface WebhookResult {
  outcome: 'processed' | 'duplicate' | 'ignored';
  affected: string[];
  findings: AuditEntry[];
}

/**
 * Subscription billing: checkout, plan changes, cancellation, Stripe webhooks, admin grants.
 *
 * Invariants:
 *  - At most one *current* (non-terminal) manual/free subscription per user; when a Stripe subscription
 *    becomes entitled, the user's manual/free ones are ended.
 *  - After any change to a user's subscription: entitlements are invalidated and, if the user lost access,
 *    their streams are stopped (`afterSubscriptionChange`).
 *  - Stripe is the source of truth for Stripe subscriptions; local rows mirror it (webhooks + immediate
 *    write-back after our own API calls).
 */
export class BillingModuleService implements BillingService {
  readonly plans: PlanCatalog;
  private gatewayFactory: GatewayFactory = defaultGatewayFactory;
  private cachedGateway: { key: string; gateway: StripeGateway } | null = null;
  /** Webhook processing chain per Stripe subscription id (see serializedPerSubscription). */
  private readonly webhookQueues = new Map<string, Promise<void>>();

  constructor(
    private readonly services: Services,
    private readonly log: FastifyBaseLogger,
  ) {
    this.plans = new PlanCatalog({
      db: services.db,
      settings: services.settings,
      entitlements: services.entitlements,
      audit: services.audit,
      log,
      gateway: () => this.gateway(),
    });
  }

  private get db() {
    return this.services.db;
  }

  private get publicUrl() {
    return this.services.config.publicUrl;
  }

  // ---- Stripe gateway ------------------------------------------------------------------------------------

  /** Replace how gateways are built (tests inject a FakeStripeGateway). `null` restores the real one. */
  setGatewayFactory(factory: GatewayFactory | null): void {
    this.gatewayFactory = factory ?? defaultGatewayFactory;
    this.cachedGateway = null;
  }

  /** The gateway for the configured secret key (rebuilt when the key changes), or null when unset. */
  async gateway(): Promise<StripeGateway | null> {
    const key = (await this.services.settings.get('billing.stripeSecretKey')).trim();
    if (!key) return null;
    if (this.cachedGateway?.key !== key) this.cachedGateway = { key, gateway: this.gatewayFactory(key) };
    return this.cachedGateway.gateway;
  }

  async isStripeConfigured(): Promise<boolean> {
    return (await this.gateway()) !== null;
  }

  private async requireGateway(): Promise<StripeGateway> {
    const gateway = await this.gateway();
    if (!gateway) throw notConfigured();
    return gateway;
  }

  /** Runs a Stripe call; provider failures become 502 `payment_provider_error` (details are logged, not leaked). */
  private async stripe<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof AppError) throw err;
      this.log.error({ err }, `Stripe request failed: ${what}`);
      throw new AppError(502, ErrorCodes.paymentProviderError, 'The payment provider could not process the request. Please try again.');
    }
  }

  // ---- Customer-facing operations ------------------------------------------------------------------------

  getSummary(userId: string): Promise<SubscriptionSummary | null> {
    return getSubscriptionSummary(this.db, userId);
  }

  async checkout(userId: string, planId: string): Promise<BillingRedirect> {
    const plan = await this.db.query.plans.findFirst({ where: eq(plans.id, planId) });
    if (!plan || !plan.isActive) throw errors.notFound('Plan');
    const user = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user) throw errors.unauthorized();

    const now = new Date();
    this.assertCanCheckout(await this.liveSubscriptions(this.db, userId), now);

    if (plan.priceCents === 0) {
      const started = await this.db.transaction(async (tx) => {
        // Re-check under the per-user lock so concurrent requests cannot both start a subscription.
        await lockUserBilling(tx, userId);
        const live = await this.liveSubscriptions(tx, userId);
        this.assertCanCheckout(live, now);
        if (live.some((s) => s.provider === 'free' && s.planId === plan.id && isEntitledSubscription(s, now))) return false;
        await this.endManualAndFree(tx, userId, now);
        await tx.insert(subscriptions).values({ userId, planId: plan.id, provider: 'free', status: 'active', currentPeriodStart: now });
        return true;
      });
      if (started) {
        await this.afterSubscriptionChange([userId]);
        await this.services.audit.record({ actorUserId: userId, action: 'subscription.start_free', targetType: 'plan', targetId: plan.id });
      }
      return { url: `${this.publicUrl}/account?subscribed=1` };
    }

    const gateway = await this.requireGateway();
    // One free trial per account: customers who already had a paid subscription start paying right away
    // (an attempt that never started — incomplete_expired — does not use up the trial).
    const [previous] = await this.db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), eq(subscriptions.provider, 'stripe'), ne(subscriptions.status, 'incomplete_expired')))
      .limit(1);
    const trialPeriodDays = plan.trialDays > 0 && !previous ? plan.trialDays : undefined;
    const automaticTax = await this.services.settings.get('billing.automaticTax');

    const createSession = async () => {
      const priceId = await this.plans.ensureStripePrice(plan, gateway);
      const customerId = await this.ensureCustomer(user, gateway);
      return gateway.createCheckoutSession({
        customerId,
        priceId,
        clientReferenceId: userId,
        metadata: { userId, planId: plan.id },
        successUrl: `${this.publicUrl}/account?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${this.publicUrl}/plans?checkout=canceled`,
        trialPeriodDays,
        automaticTax,
      });
    };

    const session = await this.stripe('create checkout session', async () => {
      // Stored Stripe ids go stale when the owner switches Stripe accounts/keys (e.g. test → live mode).
      // Forget the missing customer/price and retry with freshly created ones (at most once each).
      for (let attempt = 0; ; attempt++) {
        try {
          return await createSession();
        } catch (err) {
          if (!isStripeNotFound(err) || attempt >= 2) throw err;
          const param = String((err as { param?: unknown }).param ?? '');
          const customerMissing = param === 'customer' || (!param && /customer/i.test((err as Error).message));
          if (customerMissing && user.stripeCustomerId) {
            await this.db.update(users).set({ stripeCustomerId: null }).where(eq(users.id, userId));
            user.stripeCustomerId = null;
          } else if (!customerMissing && plan.stripePriceId) {
            await this.plans.resetStripeLinkage(plan.id);
            plan.stripePriceId = null;
            plan.stripeProductId = null;
          } else {
            throw err;
          }
          this.log.warn({ err, userId, planId: plan.id }, 'stale Stripe id; recreating it and retrying checkout');
        }
      }
    });
    return { url: session.url };
  }

  /**
   * Checkout is refused (409) while the account has any Stripe subscription (even unpaid — it must be managed,
   * not re-purchased) or a valid admin grant. A free plan never blocks: upgrading from free goes through checkout.
   */
  private assertCanCheckout(live: SubscriptionRow[], now: Date): void {
    const blocking = live.find((s) => s.provider === 'stripe' || (s.provider === 'manual' && isEntitledSubscription(s, now)));
    if (!blocking) return;
    throw new AppError(
      409,
      ErrorCodes.conflict,
      blocking.provider === 'stripe'
        ? 'You already have a subscription. Change your plan or manage billing instead.'
        : 'Your account already has an active complimentary subscription.',
      { subscriptionId: blocking.id },
    );
  }

  async changePlan(userId: string, planId: string, actor: Actor): Promise<SubscriptionSummary> {
    const current = await getCurrentSubscriptionRow(this.db, userId);
    if (!current) throw errors.notFound('Subscription');
    const target = await this.db.query.plans.findFirst({ where: eq(plans.id, planId) });
    if (!target || !target.isActive) throw errors.notFound('Plan');
    const { sub } = current;
    if (target.id === sub.planId) return serializeSubscription(sub, await serializePlan(this.db, current.plan));
    if (!isEntitledSubscription(sub)) {
      throw errors.conflict('Your subscription is not active. Update your payment method in the billing portal first.');
    }

    let row: SubscriptionRow | null | undefined;
    let pendingPayment = false;
    if (sub.provider === 'stripe') {
      if (target.priceCents === 0) throw errors.conflict('To switch to a free plan, cancel your current subscription first.');
      // Only a subscription in good standing changes plan. A trial is a trial of the plan it was started on
      // (switching would turn it into a free trial of any plan), and a past-due one has an unpaid invoice: an
      // upgrade then would grant the bigger plan on credit.
      if (sub.status === 'trialing') {
        throw errors.conflict('You can change your plan once your free trial has ended.');
      }
      if (sub.status !== 'active') {
        throw errors.conflict('Your last payment did not go through. Update your payment method in the billing portal first.');
      }
      const gateway = await this.requireGateway();
      const stripeId = this.stripeIdOf(sub);
      const updated = await this.stripe('change subscription price', async () => {
        // A Stripe subscription cannot change currency. Compare with what the customer is actually billed in:
        // the plan's currency may have been edited since (existing subscribers keep their original Price).
        const live = await gateway.retrieveSubscription(stripeId);
        if (!live) throw errors.conflict('Your subscription could not be found at the payment provider. Please contact support.');
        if (target.currency !== (live.currency ?? current.plan.currency)) {
          throw errors.conflict('This plan is billed in a different currency. Cancel your subscription and subscribe again.');
        }
        const priceId = await this.plans.ensureStripePrice(target, gateway);
        return gateway.updateSubscription(stripeId, { priceId, metadata: { userId, planId: target.id } });
      });
      // Paid first: when the proration invoice could not be charged the change is pending at Stripe and the
      // subscription keeps its current plan (the mirror follows the price, not the request). Should the invoice
      // be paid later (e.g. from the billing portal), Stripe applies the change and the webhook moves the plan.
      pendingPayment = updated.pendingUpdate;
      row = await this.syncStripeSubscription(this.db, updated, pendingPayment ? { userId } : { userId, planId: target.id });
    } else {
      // Complimentary/free subscriptions may only move between free plans; paid plans require checkout.
      if (target.priceCents > 0) throw errors.conflict('Subscribe to a paid plan through checkout.');
      [row] = await this.db.update(subscriptions).set({ planId: target.id }).where(eq(subscriptions.id, sub.id)).returning();
    }
    if (!row) throw errors.internal('Subscription could not be updated');

    await this.afterSubscriptionChange([userId]);
    if (pendingPayment) {
      await this.services.audit.record({
        actorUserId: actor.userId,
        action: 'subscription.change_plan_payment_failed',
        targetType: 'subscription',
        targetId: row.id,
        ip: actor.ip,
        meta: { fromPlanId: sub.planId, toPlanId: target.id },
      });
      throw new AppError(
        402,
        ErrorCodes.paymentRequired,
        'The payment for the new plan did not go through, so your plan was not changed. Update your payment method in the billing portal and try again.',
        { planId: row.planId },
      );
    }
    await this.services.audit.record({
      actorUserId: actor.userId,
      action: 'subscription.change_plan',
      targetType: 'subscription',
      targetId: row.id,
      ip: actor.ip,
      meta: { fromPlanId: sub.planId, toPlanId: target.id, provider: sub.provider },
    });
    return serializeSubscription(row, await serializePlan(this.db, target));
  }

  /** Stripe: cancel at period end. Manual/free: ends now. */
  async cancel(userId: string, actor: Actor): Promise<SubscriptionSummary> {
    const current = await getCurrentSubscriptionRow(this.db, userId);
    if (!current) throw errors.notFound('Subscription');
    const { sub, plan } = current;

    let row: SubscriptionRow | null | undefined;
    if (sub.provider === 'stripe') {
      if (sub.cancelAtPeriodEnd) return serializeSubscription(sub, await serializePlan(this.db, plan));
      const gateway = await this.requireGateway();
      const stripeId = this.stripeIdOf(sub);
      const updated = await this.stripe('cancel subscription', () => gateway.updateSubscription(stripeId, { cancelAtPeriodEnd: true }));
      row = await this.syncStripeSubscription(this.db, updated, { userId });
    } else {
      [row] = await this.db
        .update(subscriptions)
        .set({ status: 'canceled', canceledAt: new Date(), cancelAtPeriodEnd: false })
        .where(eq(subscriptions.id, sub.id))
        .returning();
    }
    if (!row) throw errors.internal('Subscription could not be updated');

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: actor.userId,
      action: 'subscription.cancel',
      targetType: 'subscription',
      targetId: row.id,
      ip: actor.ip,
      meta: { provider: sub.provider },
    });
    return serializeSubscription(row, await serializePlan(this.db, plan));
  }

  /** Undo a pending cancel-at-period-end (Stripe). No-op for subscriptions that are not being canceled. */
  async resume(userId: string, actor: Actor): Promise<SubscriptionSummary> {
    const current = await getCurrentSubscriptionRow(this.db, userId);
    if (!current) throw errors.notFound('Subscription');
    const { sub, plan } = current;
    if (sub.provider !== 'stripe' || !sub.cancelAtPeriodEnd) return serializeSubscription(sub, await serializePlan(this.db, plan));

    const gateway = await this.requireGateway();
    const stripeId = this.stripeIdOf(sub);
    const updated = await this.stripe('resume subscription', () => gateway.updateSubscription(stripeId, { cancelAtPeriodEnd: false }));
    const row = await this.syncStripeSubscription(this.db, updated, { userId });
    if (!row) throw errors.internal('Subscription could not be updated');

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: actor.userId,
      action: 'subscription.resume',
      targetType: 'subscription',
      targetId: row.id,
      ip: actor.ip,
    });
    return serializeSubscription(row, await serializePlan(this.db, plan));
  }

  async portal(userId: string): Promise<BillingRedirect> {
    const gateway = await this.requireGateway();
    const user = await this.db.query.users.findFirst({ where: eq(users.id, userId) });
    if (!user) throw errors.unauthorized();
    const noAccount = () => errors.conflict('There is no billing account yet. Subscribe to a paid plan first.');
    if (!user.stripeCustomerId) throw noAccount();
    const customerId = user.stripeCustomerId;
    const session = await this.stripe('create portal session', async () => {
      try {
        return await gateway.createPortalSession({ customerId, returnUrl: `${this.publicUrl}/account` });
      } catch (err) {
        // The stored customer belongs to another Stripe account/mode (keys were switched): nothing to manage here.
        if (isStripeNotFound(err)) throw noAccount();
        throw err;
      }
    });
    return { url: session.url };
  }

  async invoices(userId: string, limit = 24): Promise<BillingInvoice[]> {
    const [user] = await this.db.select({ customerId: users.stripeCustomerId }).from(users).where(eq(users.id, userId));
    if (!user?.customerId) return [];
    const gateway = await this.gateway();
    if (!gateway) return [];
    const customerId = user.customerId;
    const list = await this.stripe('list invoices', async () => {
      try {
        return await gateway.listInvoices(customerId, { limit });
      } catch (err) {
        if (isStripeNotFound(err)) return []; // customer belongs to another Stripe account
        throw err;
      }
    });
    return list.map((inv) => ({
      id: inv.id,
      number: inv.number,
      amountCents: inv.amountCents,
      currency: inv.currency,
      status: inv.status,
      createdAt: inv.created.toISOString(),
      hostedInvoiceUrl: inv.hostedInvoiceUrl,
      pdfUrl: inv.pdfUrl,
    }));
  }

  // ---- Stripe webhooks -----------------------------------------------------------------------------------

  /**
   * Verifies and processes one webhook delivery.
   *  - Idempotent: the event id is inserted into `stripe_events` in the same transaction as its effects, so
   *    duplicates are skipped and a failed delivery (rolled back) is processed again when Stripe retries.
   *  - Stripe is called *before* that transaction opens, so no pooled DB connection waits on Stripe.
   *  - Events of one subscription are processed one at a time, each re-reading Stripe's current state, so
   *    concurrent or out-of-order deliveries cannot leave an older state behind.
   *  - Event types we do not act on are acknowledged without touching the database.
   */
  async handleWebhook(payload: Buffer, signature: string | undefined): Promise<WebhookAck> {
    const secret = (await this.services.settings.get('billing.stripeWebhookSecret')).trim();
    const gateway = await this.gateway();
    if (!secret || !gateway) throw notConfigured();
    if (!signature) throw new AppError(400, ErrorCodes.invalidSignature, 'Missing Stripe-Signature header');

    let event: StripeEvent;
    try {
      event = gateway.constructWebhookEvent(payload, signature, secret);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'rejected Stripe webhook with an invalid signature');
      throw new AppError(400, ErrorCodes.invalidSignature, 'Invalid Stripe webhook signature');
    }

    const target = webhookTarget(event);
    const result: WebhookResult = target
      ? await this.serializedPerSubscription(target.subscriptionId, () => this.applyWebhookEvent(event, target, gateway))
      : { outcome: 'ignored', affected: [], findings: [] };

    if (result.outcome === 'processed') await this.afterSubscriptionChange(result.affected);
    for (const finding of result.findings) await this.services.audit.record(finding);
    this.log.info({ eventId: event.id, type: event.type, outcome: result.outcome }, 'stripe webhook');
    return {
      received: true,
      ...(result.outcome === 'duplicate' ? { duplicate: true } : {}),
      ...(result.outcome === 'ignored' ? { ignored: true } : {}),
    };
  }

  private async applyWebhookEvent(event: StripeEvent, target: WebhookTarget, gateway: StripeGateway): Promise<WebhookResult> {
    const result: WebhookResult = { outcome: 'ignored', affected: [], findings: [] };
    // Cheap pre-check so Stripe retries of processed events cost no API call (the insert below is authoritative).
    const [seen] = await this.db.select({ id: stripeEvents.id }).from(stripeEvents).where(eq(stripeEvents.id, event.id));
    if (seen) return { ...result, outcome: 'duplicate' };

    // Apply Stripe's *current* state, not the (possibly stale) event snapshot — except for terminal deletes.
    const sub = target.snapshot ?? (await gateway.retrieveSubscription(target.subscriptionId));
    if (!sub) {
      // Not in the account the configured key belongs to (e.g. a test-mode event while live keys are set):
      // never trust the snapshot then, it could grant access that Stripe will never end.
      this.log.warn({ eventId: event.id, type: event.type, subscriptionId: target.subscriptionId }, 'webhook for a subscription unknown to Stripe');
      return result;
    }

    let synced: SubscriptionRow | null = null;
    result.outcome = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(stripeEvents)
        .values({ id: event.id, type: event.type })
        .onConflictDoNothing()
        .returning({ id: stripeEvents.id });
      if (inserted.length === 0) return 'duplicate';
      const row = await this.syncStripeSubscription(tx, sub, target.hint);
      if (!row) return 'processed';
      synced = row;
      result.affected.push(row.userId);
      if (target.detectDuplicates) {
        // Two Checkout tabs completed → two paid subscriptions. Never auto-refund; flag it for the admin.
        const others = (await this.liveSubscriptions(tx, row.userId)).filter(
          (s) => s.provider === 'stripe' && s.id !== row.id && isEntitledSubscription(s),
        );
        if (others.length) {
          const ids = [sub.id, ...others.map((s) => s.stripeSubscriptionId)];
          this.log.warn({ userId: row.userId, stripeSubscriptionIds: ids }, 'user has more than one paid subscription');
          result.findings.push({ action: 'billing.duplicate_subscription', targetType: 'user', targetId: row.userId, meta: { stripeSubscriptionIds: ids } });
        }
      }
      return 'processed';
    });
    const row = synced as SubscriptionRow | null;
    if (result.outcome === 'processed' && row) {
      const finding = await this.vetTrialSafely(sub, row.userId, gateway);
      if (finding) result.findings.push(finding);
    }
    return result;
  }

  /**
   * One free trial per payment method, across accounts: the trial is otherwise only limited per account, and
   * anyone can open another account (registration is open by default, with no email verification). When a
   * trialing subscription is paid by a card (fingerprint) that already started a trial on another account,
   * the subscription is canceled at once; subscribing again then starts without a trial (the account now has
   * a Stripe subscription on record) — see `checkout`. Returns an audit finding when a trial was refused.
   *
   * Runs after a webhook event of a trialing subscription was applied, and from the reconcile job. A failure
   * (Stripe unreachable) is logged and retried with the subscription's next event or reconcile run.
   */
  private async vetTrialSafely(sub: GatewaySubscription, userId: string, gateway: StripeGateway): Promise<AuditEntry | null> {
    if (sub.status !== 'trialing') return null;
    try {
      return await this.vetTrial(sub, userId, gateway);
    } catch (err) {
      this.log.error({ err, subscriptionId: sub.id }, 'could not check the payment method of a free trial');
      return null;
    }
  }

  private async vetTrial(sub: GatewaySubscription, userId: string, gateway: StripeGateway): Promise<AuditEntry | null> {
    const [vetted] = await this.db
      .select({ fingerprint: trialPaymentFingerprints.fingerprint })
      .from(trialPaymentFingerprints)
      .where(eq(trialPaymentFingerprints.stripeSubscriptionId, sub.id))
      .limit(1);
    if (vetted) return null;
    const fingerprint = await gateway.paymentMethodFingerprint(sub.id);
    if (!fingerprint) {
      this.log.info({ subscriptionId: sub.id }, 'free trial paid by a payment method without a fingerprint; not checked for reuse');
      return null;
    }
    const [first] = await this.db
      .insert(trialPaymentFingerprints)
      .values({ fingerprint, userId, stripeSubscriptionId: sub.id })
      .onConflictDoNothing()
      .returning({ fingerprint: trialPaymentFingerprints.fingerprint });
    if (first) return null;

    const [owner] = await this.db.select().from(trialPaymentFingerprints).where(eq(trialPaymentFingerprints.fingerprint, fingerprint));
    // The same account (e.g. two checkouts completed at once) is flagged by the duplicate check instead.
    if (!owner || owner.userId === userId || owner.stripeSubscriptionId === sub.id) return null;

    const canceled = await gateway.cancelSubscriptionNow(sub.id);
    if (canceled) await this.syncStripeSubscription(this.db, canceled, { userId });
    this.log.warn({ userId, subscriptionId: sub.id }, 'canceled a free trial: its card already had a trial on another account');
    return {
      actorUserId: null,
      action: 'billing.trial_reused',
      targetType: 'user',
      targetId: userId,
      meta: { stripeSubscriptionId: sub.id, firstTrialUserId: owner.userId, firstTrialSubscriptionId: owner.stripeSubscriptionId },
    };
  }

  /**
   * Runs `fn` after every earlier call for the same Stripe subscription has settled (in-process; the reconcile
   * job covers multi-replica races). Each run re-reads Stripe, so the last committed state is the newest one.
   */
  private serializedPerSubscription<T>(subscriptionId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.webhookQueues.get(subscriptionId) ?? Promise.resolve();
    const run = previous.then(fn);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.webhookQueues.set(subscriptionId, settled);
    void settled.then(() => {
      if (this.webhookQueues.get(subscriptionId) === settled) this.webhookQueues.delete(subscriptionId);
    });
    return run;
  }

  /**
   * Upserts the local mirror of a Stripe subscription (keyed by stripeSubscriptionId). Resolves the user from
   * the existing row → hint → subscription metadata → Stripe customer id, and the plan from the price id →
   * product id → metadata.planId → hint → existing row. Returns null (logged) when either can't be resolved.
   */
  async syncStripeSubscription(
    db: DbOrTx,
    sub: GatewaySubscription,
    hint: { userId?: string | null; planId?: string | null },
  ): Promise<SubscriptionRow | null> {
    const existing = await db.query.subscriptions.findFirst({ where: eq(subscriptions.stripeSubscriptionId, sub.id) });

    let userId = existing?.userId ?? null;
    for (const candidate of [hint.userId, sub.metadata.userId]) {
      if (userId) break;
      if (!isUuid(candidate)) continue;
      const [found] = await db.select({ id: users.id }).from(users).where(eq(users.id, candidate));
      userId = found?.id ?? null;
    }
    if (!userId && sub.customerId) {
      const [found] = await db.select({ id: users.id }).from(users).where(eq(users.stripeCustomerId, sub.customerId));
      userId = found?.id ?? null;
    }
    if (!userId) {
      this.log.warn({ subscriptionId: sub.id, customerId: sub.customerId }, 'Stripe subscription does not belong to a known user');
      return null;
    }

    const planId = await this.resolvePlanId(db, sub, hint.planId ?? null, existing?.planId ?? null);
    if (!planId) {
      this.log.warn({ subscriptionId: sub.id, priceId: sub.priceId }, 'Stripe subscription price does not match any plan');
      return null;
    }

    const state = {
      planId,
      status: sub.status,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      canceledAt: sub.canceledAt,
      trialEnd: sub.trialEnd,
      // Stripe mirrors carry no admin note; this clears MISSING_AT_STRIPE_NOTE when Stripe knows the id again.
      note: null,
    };
    const resolvedUserId = userId;
    // Own transaction (a savepoint when called inside one) so the upsert and the superseding of
    // complimentary/free subscriptions are atomic and serialized with other writes for this user.
    return db.transaction(async (tx) => {
      await lockUserBilling(tx, resolvedUserId);
      const [row] = await tx
        .insert(subscriptions)
        .values({ userId: resolvedUserId, provider: 'stripe', stripeSubscriptionId: sub.id, ...state })
        .onConflictDoUpdate({ target: subscriptions.stripeSubscriptionId, set: { ...state, updatedAt: new Date() } })
        .returning();

      if (row && isEntitledSubscription(row)) {
        // The paid subscription supersedes any complimentary/free one.
        await this.endManualAndFree(tx, resolvedUserId, new Date(), row.id);
      }
      if (sub.customerId) {
        // Remember the customer for the portal/invoices (unless another account already owns it).
        const owner = tx.select({ id: users.id }).from(users).where(eq(users.stripeCustomerId, sub.customerId));
        await tx
          .update(users)
          .set({ stripeCustomerId: sub.customerId })
          .where(and(eq(users.id, resolvedUserId), isNull(users.stripeCustomerId), notExists(owner)));
      }
      return row ?? null;
    });
  }

  private async resolvePlanId(db: DbOrTx, sub: GatewaySubscription, hintPlanId: string | null, existingPlanId: string | null) {
    if (sub.priceId) {
      const [byPrice] = await db.select({ id: plans.id }).from(plans).where(eq(plans.stripePriceId, sub.priceId));
      if (byPrice) return byPrice.id;
    }
    if (sub.productId) {
      // Grandfathered subscribers on a retired Price still map through the plan's Product.
      const [byProduct] = await db.select({ id: plans.id }).from(plans).where(eq(plans.stripeProductId, sub.productId));
      if (byProduct) return byProduct.id;
    }
    for (const candidate of [sub.metadata.planId, hintPlanId]) {
      if (!isUuid(candidate)) continue;
      const [found] = await db.select({ id: plans.id }).from(plans).where(eq(plans.id, candidate));
      if (found) return found.id;
    }
    return existingPlanId;
  }

  // ---- Admin operations ----------------------------------------------------------------------------------

  async grantManualSubscription(input: {
    userId: string;
    planId: string;
    currentPeriodEnd?: Date | null;
    note?: string | null;
    actorUserId?: string | null;
    force?: boolean;
    ip?: string;
  }): Promise<SubscriptionSummary> {
    const { userId } = input;
    const user = await this.db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true } });
    if (!user) throw errors.notFound('User');
    const plan = await this.db.query.plans.findFirst({ where: eq(plans.id, input.planId) });
    if (!plan) throw errors.notFound('Plan');
    const now = new Date();
    const periodEnd = input.currentPeriodEnd ?? null;
    if (periodEnd && periodEnd <= now) throw errors.badRequest('currentPeriodEnd must be in the future');

    const paysThroughStripe = (stripeLive: SubscriptionRow[]) =>
      new AppError(
        409,
        ErrorCodes.conflict,
        'This user pays through Stripe. Retry with force=true to cancel the Stripe subscription immediately.',
        { stripeSubscriptionIds: stripeLive.map((s) => s.stripeSubscriptionId) },
      );
    const stripeLive = (await this.liveSubscriptions(this.db, userId)).filter((s) => s.provider === 'stripe');
    if (stripeLive.length && !input.force) throw paysThroughStripe(stripeLive);
    const canceledStripe = stripeLive.length ? await this.cancelStripeNow(stripeLive) : [];

    const row = await this.db.transaction(async (tx) => {
      await lockUserBilling(tx, userId);
      // A paid subscription may have started meanwhile (webhook); never silently stack a grant on top of it.
      const startedMeanwhile = (await this.liveSubscriptions(tx, userId)).filter((s) => s.provider === 'stripe');
      if (startedMeanwhile.length) throw paysThroughStripe(startedMeanwhile);
      await this.endManualAndFree(tx, userId, now);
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
      return created!;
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
        ...(canceledStripe.length ? { canceledStripeSubscriptionIds: canceledStripe } : {}),
      },
    });
    return serializeSubscription(row, await serializePlan(this.db, plan));
  }

  async revokeSubscriptions(userId: string, opts: { actorUserId?: string | null; ip?: string } = {}): Promise<number> {
    const live = await this.liveSubscriptions(this.db, userId);
    if (live.length === 0) return 0;
    const stripeLive = live.filter((s) => s.provider === 'stripe');
    const canceledStripe = stripeLive.length ? await this.cancelStripeNow(stripeLive) : [];
    const ended = await this.db.transaction(async (tx) => {
      await lockUserBilling(tx, userId);
      return this.endManualAndFree(tx, userId, new Date());
    });

    await this.afterSubscriptionChange([userId]);
    await this.services.audit.record({
      actorUserId: opts.actorUserId ?? null,
      action: 'subscription.revoke',
      targetType: 'user',
      targetId: userId,
      ip: opts.ip,
      meta: { endedSubscriptionIds: ended, canceledStripeSubscriptionIds: canceledStripe },
    });
    return ended.length + stripeLive.length;
  }

  async syncCustomerEmail(userId: string, email: string): Promise<void> {
    let customerId: string | null = null;
    try {
      const gateway = await this.gateway();
      if (!gateway) return;
      // Sends the address stored now, then re-reads it: a second change that committed while this call was in
      // flight may have reached Stripe first, and must not end up overwritten by this older address.
      let sent: string | null = null;
      for (let round = 0; round < EMAIL_SYNC_MAX_ROUNDS; round++) {
        const [user] = await this.db
          .select({ customerId: users.stripeCustomerId, email: users.email })
          .from(users)
          .where(eq(users.id, userId));
        if (!user?.customerId) return;
        customerId = user.customerId;
        if (user.email === sent) return;
        // A newer change already replaced this address before anything was sent: its own sync sends it.
        if (round === 0 && user.email !== email) {
          this.log.debug({ userId, customerId }, 'skipping a stale Stripe customer email sync');
          return;
        }
        await gateway.updateCustomer(customerId, { email: user.email });
        sent = user.email;
        this.log.info({ userId, customerId }, 'updated the Stripe customer email');
      }
    } catch (err) {
      this.log.error({ err, userId, customerId }, 'could not update the Stripe customer email');
      const reason = customerId === null ? 'internal_error' : isStripeNotFound(err) ? 'customer_not_found' : 'provider_error';
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      // The contract is "never throws": an audit failure (database down) is only logged.
      await this.services.audit
        .record({
          actorUserId: userId,
          action: 'billing.customer_email_sync_failed',
          targetType: 'user',
          targetId: userId,
          meta: { customerId, reason, message },
        })
        .catch((auditErr: unknown) => this.log.error({ err: auditErr, userId }, 'could not audit-log a failed Stripe email sync'));
    }
  }

  // ---- Jobs ----------------------------------------------------------------------------------------------

  /** Ends manual/free grants past their end date. Returns how many were ended. */
  async expireGrants(): Promise<number> {
    const now = new Date();
    const expired = await this.db
      .update(subscriptions)
      .set({ status: 'canceled', canceledAt: now })
      .where(
        and(
          inArray(subscriptions.provider, ['manual', 'free']),
          inArray(subscriptions.status, [...ENTITLED_STATUSES]),
          isNotNull(subscriptions.currentPeriodEnd),
          lte(subscriptions.currentPeriodEnd, now),
        ),
      )
      .returning({ userId: subscriptions.userId });
    if (expired.length) {
      this.log.info({ count: expired.length }, 'expired complimentary subscriptions');
      await this.afterSubscriptionChange(expired.map((r) => r.userId));
    }
    return expired.length;
  }

  /**
   * Re-syncs every live Stripe subscription from Stripe (returns how many were checked) and prunes old
   * webhook idempotency records — Stripe stops retrying a delivery after 3 days, so 30 days is ample.
   *
   * A live local mirror that Stripe no longer knows (typically: the owner switched from test to live keys) is
   * ended — Stripe subscriptions are entitled until Stripe says otherwise, so it would otherwise grant access
   * forever. Mirrors ended that way are re-checked for 35 days and restored if the id shows up again (a
   * temporarily wrong key must not end real subscriptions for good).
   */
  async reconcileStripe(): Promise<number> {
    const now = new Date();
    await this.db.delete(stripeEvents).where(lte(stripeEvents.processedAt, new Date(now.getTime() - 30 * 86_400_000)));
    const gateway = await this.gateway();
    if (!gateway) return 0;
    const rows = await this.db
      .select({ id: subscriptions.id, stripeId: subscriptions.stripeSubscriptionId, status: subscriptions.status })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.provider, 'stripe'),
          isNotNull(subscriptions.stripeSubscriptionId),
          or(
            notInArray(subscriptions.status, [...TERMINAL_STATUSES]),
            and(eq(subscriptions.note, MISSING_AT_STRIPE_NOTE), gte(subscriptions.canceledAt, new Date(now.getTime() - MISSING_RECHECK_MS))),
          ),
        ),
      );
    const affected: string[] = [];
    let missing = 0;
    for (const { id, stripeId, status } of rows) {
      try {
        const sub = await gateway.retrieveSubscription(stripeId!);
        if (sub) {
          const row = await this.syncStripeSubscription(this.db, sub, {});
          if (row) {
            affected.push(row.userId);
            const finding = await this.vetTrialSafely(sub, row.userId, gateway);
            if (finding) await this.services.audit.record(finding);
          }
          continue;
        }
        if (isTerminalStatus(status)) continue; // ended earlier and still unknown
        const [ended] = await this.db
          .update(subscriptions)
          .set({ status: 'canceled', canceledAt: now, cancelAtPeriodEnd: false, note: MISSING_AT_STRIPE_NOTE })
          .where(and(eq(subscriptions.id, id), notInArray(subscriptions.status, [...TERMINAL_STATUSES])))
          .returning({ userId: subscriptions.userId });
        if (ended) {
          missing++;
          affected.push(ended.userId);
        }
      } catch (err) {
        this.log.warn({ err, stripeSubscriptionId: stripeId }, 'Stripe reconcile failed for subscription');
      }
    }
    if (missing) {
      this.log.warn({ count: missing }, 'ended local Stripe subscriptions that Stripe does not know (Stripe keys changed?)');
      await this.services.audit.record({ action: 'billing.reconcile_missing', targetType: 'subscription', meta: { count: missing } });
    }
    await this.afterSubscriptionChange(affected);
    return rows.length;
  }

  // ---- Helpers -------------------------------------------------------------------------------------------

  /**
   * Invalidate cached entitlements; when a user no longer has access, stop their streams immediately.
   * Never throws (the subscription change itself already happened).
   */
  async afterSubscriptionChange(userIds: string[]): Promise<void> {
    for (const userId of new Set(userIds)) {
      this.services.entitlements.invalidate(userId);
      try {
        const entitlements = await this.services.entitlements.getForUser(userId);
        if (!entitlements.active) await this.services.playback.stopUserSessions(userId, 'subscription_ended');
      } catch (err) {
        this.log.error({ err, userId }, 'post-subscription-change hook failed');
      }
    }
  }

  /** Non-terminal subscriptions of a user, newest first. */
  private liveSubscriptions(db: DbOrTx, userId: string): Promise<SubscriptionRow[]> {
    return db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), notInArray(subscriptions.status, [...TERMINAL_STATUSES])))
      .orderBy(desc(subscriptions.createdAt));
  }

  /** Ends the user's live manual/free subscriptions (optionally except one). Returns the ended ids. */
  private async endManualAndFree(db: DbOrTx, userId: string, now: Date, exceptId?: string): Promise<string[]> {
    const ended = await db
      .update(subscriptions)
      .set({ status: 'canceled', canceledAt: now, cancelAtPeriodEnd: false })
      .where(
        and(
          eq(subscriptions.userId, userId),
          inArray(subscriptions.provider, ['manual', 'free']),
          notInArray(subscriptions.status, [...TERMINAL_STATUSES]),
          exceptId ? ne(subscriptions.id, exceptId) : sql`true`,
        ),
      )
      .returning({ id: subscriptions.id });
    return ended.map((r) => r.id);
  }

  /** Cancels Stripe subscriptions immediately at Stripe and mirrors the result locally. */
  private async cancelStripeNow(rows: SubscriptionRow[]): Promise<string[]> {
    const gateway = await this.requireGateway();
    const canceled: string[] = [];
    for (const sub of rows) {
      const stripeId = this.stripeIdOf(sub);
      const result = await this.stripe('cancel subscription now', () => gateway.cancelSubscriptionNow(stripeId));
      if (result) {
        await this.syncStripeSubscription(this.db, result, { userId: sub.userId });
      } else {
        // Unknown at Stripe (other account / deleted test data): end the local mirror.
        await this.db
          .update(subscriptions)
          .set({ status: 'canceled', canceledAt: new Date(), cancelAtPeriodEnd: false })
          .where(eq(subscriptions.id, sub.id));
      }
      canceled.push(stripeId);
    }
    return canceled;
  }

  private async ensureCustomer(user: UserRow, gateway: StripeGateway): Promise<string> {
    if (user.stripeCustomerId) return user.stripeCustomerId;
    const customer = await gateway.createCustomer({ email: user.email, name: user.displayName, metadata: { userId: user.id } });
    // Conditional write: if a concurrent checkout already stored a customer, use that one.
    const [stored] = await this.db
      .update(users)
      .set({ stripeCustomerId: customer.id })
      .where(and(eq(users.id, user.id), isNull(users.stripeCustomerId)))
      .returning({ customerId: users.stripeCustomerId });
    if (stored?.customerId) {
      user.stripeCustomerId = stored.customerId;
      return stored.customerId;
    }
    const [fresh] = await this.db.select({ customerId: users.stripeCustomerId }).from(users).where(eq(users.id, user.id));
    user.stripeCustomerId = fresh?.customerId ?? customer.id;
    return user.stripeCustomerId;
  }

  private stripeIdOf(sub: SubscriptionRow): string {
    if (!sub.stripeSubscriptionId) throw errors.internal('Stripe subscription id missing');
    return sub.stripeSubscriptionId;
  }
}

/** Which Stripe subscription a webhook event is about, or null when there is nothing for us to do. */
function webhookTarget(event: StripeEvent): WebhookTarget | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
      if (session.mode !== 'subscription' || !subscriptionId) return null; // one-off payment
      return {
        subscriptionId,
        hint: { userId: session.client_reference_id ?? session.metadata?.userId ?? null, planId: session.metadata?.planId ?? null },
        detectDuplicates: true,
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      return { subscriptionId: event.data.object.id, hint: {} };
    case 'customer.subscription.deleted':
      // Terminal: the snapshot is final (and Stripe would return the same).
      return { subscriptionId: event.data.object.id, hint: {}, snapshot: normalizeSubscription(event.data.object) };
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subscriptionId = invoiceSubscriptionId(event.data.object);
      return subscriptionId ? { subscriptionId, hint: {} } : null; // null: one-off invoice
    }
    default:
      return null;
  }
}

export type { PlanRow };
