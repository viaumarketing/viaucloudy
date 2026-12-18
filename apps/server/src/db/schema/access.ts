import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, primaryKey, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { libraries } from './media';
import { createdAt, pk, ts, updatedAt } from './_shared';

/**
 * An access level ("Family", "Friends", "Kids", "Movies only" ...): screens, picture quality and libraries.
 * Vyntrix never charges viewers; the owner gives levels to accounts. The table keeps its old name (`plans`).
 */
export const plans = pgTable(
  'plans',
  {
    id: pk(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    maxStreams: smallint('max_streams').notNull().default(1), // simultaneous screens
    maxProfiles: smallint('max_profiles').notNull().default(5),
    maxQuality: text('max_quality', { enum: ['480p', '720p', '1080p', '2160p'] })
      .notNull()
      .default('1080p'),
    downloadsEnabled: boolean('downloads_enabled').notNull().default(false),
    maxDownloadDevices: smallint('max_download_devices').notNull().default(0),
    /** If false, the level grants every library. If true, only libraries listed in plan_libraries. */
    restrictLibraries: boolean('restrict_libraries').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true), // can be given to accounts
    /** Given to accounts that sign up on their own (open sign-ups). At most one level. */
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('plans_slug_uq').on(t.slug),
    uniqueIndex('plans_default_uq')
      .on(t.isDefault)
      .where(sql`${t.isDefault}`),
  ],
);

/** Libraries included in a level when plans.restrict_libraries = true. */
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

/**
 * An account's access to a level (the table keeps its old name). At most one live (non-terminal) row per user
 * is enforced in code. `stripe` rows and the statuses other than `active`/`canceled` come from earlier versions,
 * which sold plans; they count until `current_period_end` like any other row.
 */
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
    currentPeriodStart: ts('current_period_start'),
    currentPeriodEnd: ts('current_period_end'), // null = no end date
    canceledAt: ts('canceled_at'),
    grantedByUserId: uuid('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The invite link the account joined with, if any. */
    inviteId: uuid('invite_id').references(() => invites.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('subscriptions_user_idx').on(t.userId)],
);

/**
 * Invite links (`${publicUrl}/invite/<code>`): people join with one while sign-ups are closed, and get its
 * access level. Only a SHA-256 hash of the code is stored; the link is shown once, when it is made.
 */
export const invites = pgTable(
  'invites',
  {
    id: pk(),
    codeHash: text('code_hash').notNull(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    note: text('note'),
    maxUses: smallint('max_uses').notNull().default(1),
    uses: smallint('uses').notNull().default(0),
    /** Days of access from joining; null = no end date. */
    accessDays: smallint('access_days'),
    expiresAt: ts('expires_at'),
    revokedAt: ts('revoked_at'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('invites_code_hash_uq').on(t.codeHash), index('invites_plan_idx').on(t.planId)],
);
