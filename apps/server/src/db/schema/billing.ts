import { boolean, index, integer, jsonb, pgTable, primaryKey, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { libraries } from './media';
import { createdAt, pk, ts, updatedAt } from './_shared';

/**
 * A sellable package ("Basic", "Standard", "Premium", "Kids", "Movies Only" ...).
 * Admins manage plans in the dashboard; plans with a price are synced to a Stripe Product + Price.
 */
export const plans = pgTable(
  'plans',
  {
    id: pk(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    priceCents: integer('price_cents').notNull().default(0),
    currency: text('currency').notNull().default('usd'),
    interval: text('interval', { enum: ['month', 'year'] })
      .notNull()
      .default('month'),
    trialDays: smallint('trial_days').notNull().default(0),
    maxStreams: smallint('max_streams').notNull().default(1), // simultaneous screens
    maxProfiles: smallint('max_profiles').notNull().default(5),
    maxQuality: text('max_quality', { enum: ['480p', '720p', '1080p', '2160p'] })
      .notNull()
      .default('1080p'),
    downloadsEnabled: boolean('downloads_enabled').notNull().default(false),
    maxDownloadDevices: smallint('max_download_devices').notNull().default(0),
    /** If false, the plan grants every library. If true, only libraries listed in plan_libraries. */
    restrictLibraries: boolean('restrict_libraries').notNull().default(false),
    /** Marketing bullet points shown on the pricing page. */
    features: jsonb('features').$type<string[]>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true), // purchasable
    isFeatured: boolean('is_featured').notNull().default(false), // "Most popular" highlight
    sortOrder: integer('sort_order').notNull().default(0),
    stripeProductId: text('stripe_product_id'),
    stripePriceId: text('stripe_price_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('plans_slug_uq').on(t.slug)],
);

/** Libraries included in a plan when plans.restrict_libraries = true. */
export const planLibraries = pgTable(
  'plan_libraries',
  {
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    libraryId: uuid('library_id')
      .notNull()
      .references(() => libraries.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.planId, t.libraryId] })],
);

/** A user's subscription. At most one non-terminal subscription per user is enforced in code. */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    provider: text('provider', { enum: ['stripe', 'manual', 'free'] }).notNull(),
    status: text('status', {
      enum: ['trialing', 'active', 'past_due', 'canceled', 'incomplete', 'incomplete_expired', 'unpaid', 'paused'],
    }).notNull(),
    stripeSubscriptionId: text('stripe_subscription_id'),
    currentPeriodStart: ts('current_period_start'),
    currentPeriodEnd: ts('current_period_end'), // null = no expiry (manual/free grants)
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    canceledAt: ts('canceled_at'),
    trialEnd: ts('trial_end'),
    grantedByUserId: uuid('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('subscriptions_user_idx').on(t.userId),
    uniqueIndex('subscriptions_stripe_uq').on(t.stripeSubscriptionId),
  ],
);

/** Processed Stripe webhook events (idempotency). */
export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(), // Stripe event id (evt_...)
  type: text('type').notNull(),
  processedAt: ts('processed_at').notNull().defaultNow(),
});

/**
 * Payment methods (card / bank account fingerprints at Stripe) that already started a free trial: one trial per
 * payment method across all accounts, so new sign-ups with the same card get no second trial. Kept when the
 * account that used it is deleted.
 */
export const trialPaymentFingerprints = pgTable(
  'trial_payment_fingerprints',
  {
    fingerprint: text('fingerprint').primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    stripeSubscriptionId: text('stripe_subscription_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('trial_payment_fingerprints_subscription_idx').on(t.stripeSubscriptionId)],
);
