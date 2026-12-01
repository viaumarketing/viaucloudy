import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core';
import { devices, profiles, users } from './auth';
import { episodes, mediaFiles, titles } from './media';
import { createdAt, pk, ts, updatedAt } from './_shared';

/**
 * Resume position per profile per movie / episode. `episodeId` is null for movies.
 * Unique with NULLS NOT DISTINCT so a movie has exactly one row per profile.
 */
export const watchProgress = pgTable(
  'watch_progress',
  {
    id: pk(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'cascade' }),
    positionMs: integer('position_ms').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    /** Set once >= 90% watched or credits reached. Completed items leave "Continue Watching". */
    completed: boolean('completed').notNull().default(false),
    /** User removed the title from Continue Watching. Reset when they play it again. */
    hiddenFromContinue: boolean('hidden_from_continue').notNull().default(false),
    /** Last time the item was watched to the end. Kept when it is watched again (rewatching keeps "Watched"). */
    watchedAt: ts('watched_at'),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('watch_progress_profile_item_uq').on(t.profileId, t.titleId, t.episodeId).nullsNotDistinct(),
    index('watch_progress_profile_updated_idx').on(t.profileId, t.updatedAt),
  ],
);

/** One row per finished (or substantially watched) viewing — drives Top 10, history and recommendations. */
export const watchHistory = pgTable(
  'watch_history',
  {
    id: pk(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'cascade' }),
    watchedMs: integer('watched_ms').notNull().default(0),
    watchedAt: ts('watched_at').notNull().defaultNow(),
  },
  (t) => [
    index('watch_history_profile_idx').on(t.profileId, t.watchedAt),
    index('watch_history_title_idx').on(t.titleId, t.watchedAt),
    // Catalog Top 10: server-wide plays of the last 7 days (range scan instead of reading all history).
    index('watch_history_watched_idx').on(t.watchedAt),
  ],
);

export const myList = pgTable(
  'my_list',
  {
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    addedAt: ts('added_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.titleId] })],
);

export const titleRatings = pgTable(
  'title_ratings',
  {
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    rating: text('rating', { enum: ['down', 'up', 'love'] }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.titleId] })],
);

/**
 * A playback (stream) session. Active = endedAt is null and lastHeartbeatAt is recent.
 * Used to enforce the plan's simultaneous-stream limit and to show "Now Playing" in the admin dashboard.
 */
export const playbackSessions = pgTable(
  'playback_sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
    mediaFileId: uuid('media_file_id')
      .notNull()
      .references(() => mediaFiles.id, { onDelete: 'cascade' }),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    episodeId: uuid('episode_id').references(() => episodes.id, { onDelete: 'cascade' }),
    method: text('method', { enum: ['direct_play', 'direct_stream', 'transcode'] }).notNull(),
    quality: text('quality'), // effective output quality label e.g. "1080p"
    /** Decision details: target codecs, bitrate, audio/subtitle selection, burn-in, hw accel ... */
    decision: jsonb('decision').$type<Record<string, unknown>>().notNull().default({}),
    clientInfo: jsonb('client_info').$type<Record<string, unknown>>().notNull().default({}),
    state: text('state', { enum: ['starting', 'playing', 'paused', 'buffering', 'ended'] })
      .notNull()
      .default('starting'),
    positionMs: integer('position_ms').notNull().default(0),
    /** Content actually watched in this session (sum of forward position deltas between heartbeats; seeks excluded). */
    watchedMs: integer('watched_ms').notNull().default(0),
    ip: text('ip'),
    startedAt: ts('started_at').notNull().defaultNow(),
    lastHeartbeatAt: ts('last_heartbeat_at').notNull().defaultNow(),
    endedAt: ts('ended_at'),
    endReason: text('end_reason'), // stopped, timeout, killed_by_admin, replaced ...
    createdAt: createdAt(),
  },
  (t) => [
    index('playback_sessions_user_active_idx').on(t.userId, t.endedAt),
    index('playback_sessions_heartbeat_idx').on(t.lastHeartbeatAt),
    // Open sessions only: the per-minute reaper (stale heartbeats), transcoder-slot counts and "now playing"
    // stay proportional to live streams instead of scanning every historical session.
    index('playback_sessions_open_heartbeat_idx').on(t.lastHeartbeatAt).where(sql`${t.endedAt} is null`),
  ],
);
