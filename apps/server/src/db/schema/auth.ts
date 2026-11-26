import { boolean, index, integer, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, ts, updatedAt } from './_shared';

/** An account (the paying customer / household). Owns profiles, devices, subscription. */
export const users = pgTable(
  'users',
  {
    id: pk(),
    email: text('email').notNull(), // stored lower-cased
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name'),
    role: text('role', { enum: ['owner', 'admin', 'user'] })
      .notNull()
      .default('user'),
    country: text('country'), // ISO-3166 alpha-2, optional
    emailVerifiedAt: ts('email_verified_at'),
    disabledAt: ts('disabled_at'),
    stripeCustomerId: text('stripe_customer_id'),
    lastLoginAt: ts('last_login_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    uniqueIndex('users_stripe_customer_uq').on(t.stripeCustomerId),
  ],
);

/** A signed-in client installation (browser, phone, TV ...). */
export const devices = pgTable(
  'devices',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    platform: text('platform').notNull(), // contracts Platform enum
    appVersion: text('app_version'),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    lastIp: text('last_ip'),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('devices_user_idx').on(t.userId)],
);

/**
 * Refresh-token session. One per device sign-in. Refresh tokens are rotated on every use;
 * only a SHA-256 hash is stored. `profileId` remembers the currently selected profile so that
 * refreshed access tokens keep the `pid` claim.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    /** Hash of the previous refresh token — lets us detect token reuse (theft) and revoke the session. */
    previousTokenHash: text('previous_token_hash'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    lastUsedAt: ts('last_used_at').notNull().defaultNow(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('sessions_refresh_hash_uq').on(t.refreshTokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_device_idx').on(t.deviceId),
    index('sessions_prev_hash_idx').on(t.previousTokenHash),
  ],
);

/**
 * OAuth 2.0 device-authorization style pairing for TVs ("Go to example.com/activate and enter ABCD-1234").
 * The TV holds `deviceCode` (secret, hashed here) and polls; a signed-in user approves `userCode`.
 */
export const deviceCodes = pgTable(
  'device_codes',
  {
    id: pk(),
    userCode: text('user_code').notNull(), // e.g. "BCDF-GHJK" (no vowels / ambiguous chars)
    deviceCodeHash: text('device_code_hash').notNull(),
    deviceName: text('device_name').notNull(),
    platform: text('platform').notNull(),
    appVersion: text('app_version'),
    approvedByUserId: uuid('approved_by_user_id').references(() => users.id, { onDelete: 'cascade' }),
    approvedAt: ts('approved_at'),
    deniedAt: ts('denied_at'),
    consumedAt: ts('consumed_at'),
    lastPolledAt: ts('last_polled_at'),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('device_codes_user_code_uq').on(t.userCode),
    uniqueIndex('device_codes_device_hash_uq').on(t.deviceCodeHash),
  ],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('password_reset_token_hash_uq').on(t.tokenHash),
    index('password_reset_tokens_user_idx').on(t.userId),
  ],
);

/** Viewer profiles inside an account ("Who's watching?"). */
export const profiles = pgTable(
  'profiles',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    avatar: text('avatar').notNull().default('avatar-01'), // key into the built-in avatar set
    isKids: boolean('is_kids').notNull().default(false),
    /** Max maturity level this profile may watch (0, 7, 13, 16, 18). */
    maturityLevel: smallint('maturity_level').notNull().default(18),
    pinHash: text('pin_hash'), // optional 4-digit profile lock (argon2)
    language: text('language').notNull().default('en'),
    subtitleLanguage: text('subtitle_language'), // null = off
    audioLanguage: text('audio_language'),
    autoplayNextEpisode: boolean('autoplay_next_episode').notNull().default(true),
    autoplayPreviews: boolean('autoplay_previews').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('profiles_user_idx').on(t.userId)],
);

/** Append-only security / admin audit trail. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: pk(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(), // e.g. "user.login", "plan.update", "library.scan"
    targetType: text('target_type'),
    targetId: text('target_id'),
    ip: text('ip'),
    meta: text('meta'), // JSON string (kept as text to stay schema-agnostic)
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt), index('audit_log_actor_idx').on(t.actorUserId)],
);
