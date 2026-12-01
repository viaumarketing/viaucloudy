import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  ErrorCodes,
  PLAYBACK_HEARTBEAT_INTERVAL_MS,
  type ClientCapabilities,
  type NextEpisode,
  type OfflineProgressItem,
  type PlaybackInfo,
  type PlaybackMethod,
  type PlaybackProgressRequest,
  type PlaybackProgressResponse,
  type PlaybackState,
  type Quality,
  type StartPlaybackRequest,
  type StopPlaybackResponse,
  type SubtitleSelection,
  type SwitchPlaybackRequest,
} from '@viaucloudy/contracts';
import type { AppConfig } from '../../config';
import type { Db, DbOrTx } from '../../db/client';
import {
  devices,
  episodes,
  externalSubtitles,
  libraries,
  mediaFiles,
  playbackSessions,
  profiles,
  seasons,
  titles,
  users,
  watchHistory,
  watchProgress,
} from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import type { TokenService } from '../../lib/tokens';
import type { Entitlements, EntitlementService } from '../../services/entitlements';
import type { SettingsService } from '../../services/settings';
import type { ActiveSessionInfo, PlaybackService } from '../../services/types';
import { isTitleVisible, titleVisibility, type Viewer } from '../../services/visibility';
import type { RequestProfile } from '../../types/fastify';
import {
  canEncodeHevc,
  decidePlayback,
  PlaybackNotSupportedError,
  qualityBox,
  type DecisionInput,
  type MediaFacts,
  type PlaybackDecision,
} from './decision';
import { nextEpisodeAfter, nextUpEpisode, toNextEpisode, type EpisodeRow } from './episodes';
import { isSafeContainer, type HwAccel } from './ffmpeg-args';
import { mimeForContainer } from './file-stream';
import { keyframeSegments, uniformSegments, type Segment } from './hls';
import type { KeyframeIndexer } from './keyframes';
import { resolveInMediaRoots } from './media-paths';
import { playbackGoneError, playbackRaceError } from './race-errors';
import type { StreamPlan, TranscodeManager } from './transcoder';
import {
  audioTracks,
  episodeLabel,
  selectAudio,
  selectSubtitle,
  subtitleTracks,
  toSubtitleChoice,
  type ExternalSubtitleRow,
  type SubtitleTrackInfo,
} from './tracks';

type MediaFileRow = typeof mediaFiles.$inferSelect;
type TitleRow = typeof titles.$inferSelect;
type SessionRow = typeof playbackSessions.$inferSelect;

/** A `watch_history` row is written when at least this much (or half the runtime) was watched. */
export const HISTORY_MIN_WATCHED_MS = 5 * 60_000;
/** Positions below this are not persisted as resume points. */
const MIN_PROGRESS_MS = 1_000;
/** Remux playlists with segments longer than this (sparse keyframes) fall back to transcoding. */
const MAX_REMUX_SEGMENT_FACTOR = 4;

/** What is persisted in `playback_sessions.decision`. */
export interface StoredDecision extends PlaybackDecision {
  generation: number;
  segmentSeconds: number;
  startPositionMs: number;
  audioStreamIndex: number | null;
  subtitle: SubtitleSelection | null;
  requestedMaxQuality: Quality | null;
  planMaxQuality: Quality;
  hwAccel: HwAccel;
  preset: string;
}

export interface PlaybackDeps {
  db: Db;
  config: AppConfig;
  settings: SettingsService;
  tokens: TokenService;
  entitlements: EntitlementService;
  log: FastifyBaseLogger;
  manager: TranscodeManager;
  keyframes: KeyframeIndexer;
  /** Route prefix the module is mounted on ("/api/v1"), used to build absolute stream paths. */
  apiPrefix: string;
  /** How long POST /playback/start waits for a first-time keyframe index before falling back to transcoding. */
  keyframeWaitMs?: number;
}

export interface PlaybackContext {
  userId: string;
  deviceId: string;
  ip: string | null;
  profile: RequestProfile;
  entitlements: Entitlements;
}

/** Stream session as needed by the /stream routes. */
export interface StreamSession {
  session: SessionRow;
  media: MediaFileRow;
  decision: StoredDecision;
}

/** Content watched between two heartbeats: forward progress that is plausible for the elapsed wall time. */
export function watchedDelta(prevPositionMs: number, positionMs: number, elapsedMs: number): number {
  const delta = positionMs - prevPositionMs;
  if (delta <= 0) return 0;
  // ≤ 2x playback speed plus 2s of timer/network jitter; anything larger is a seek.
  return delta <= elapsedMs * 2 + 2_000 ? delta : 0;
}

/**
 * `watchedDelta()` evaluated inside the UPDATE against the row's current position / heartbeat time (SET sees the
 * old row), so concurrent or retried heartbeats are serialised by the row lock and never count a stretch twice.
 */
function watchedDeltaSql(positionMs: number, now: Date): SQL {
  const delta = sql`(${positionMs}::int - ${playbackSessions.positionMs})`;
  const elapsedMs = sql`(extract(epoch from (${now.toISOString()}::timestamptz - ${playbackSessions.lastHeartbeatAt})) * 1000)`;
  return sql`(case when ${delta} > 0 and ${delta} <= ${elapsedMs} * 2 + 2000 then ${delta} else 0 end)::int`;
}

const releaseDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/** 403 `coming_soon`: the title or season is scheduled for `availableFrom` (`details.availableFrom`, ISO). */
export const comingSoon = (availableFrom: Date) =>
  new AppError(403, ErrorCodes.comingSoon, `Coming soon: available on ${releaseDate.format(availableFrom)}.`, {
    availableFrom: availableFrom.toISOString(),
  });

export function isCompleted(positionMs: number, durationMs: number, threshold: number, creditsStartMs: number | null): boolean {
  if (creditsStartMs !== null && creditsStartMs > 0 && positionMs >= creditsStartMs) return true;
  return durationMs > 0 && positionMs >= durationMs * threshold;
}

export class PlaybackModuleService implements PlaybackService {
  private plans = new Map<string, StreamPlan>();

  constructor(private readonly deps: PlaybackDeps) {}

  /** The HLS transcoder manager (admin info, tests). */
  get manager(): TranscodeManager {
    return this.deps.manager;
  }

  private get db(): Db {
    return this.deps.db;
  }

  // ==========================================================================================================
  // Start
  // ==========================================================================================================

  async start(ctx: PlaybackContext, body: StartPlaybackRequest): Promise<PlaybackInfo> {
    const viewer = this.viewer(ctx.profile, ctx.entitlements);
    const title = await this.loadTitleForViewer(body.titleId, viewer);
    const episode = await this.resolveEpisode(title, body.episodeId, ctx.profile.id);
    const [profileRow, cfg] = await Promise.all([
      this.db.query.profiles.findFirst({ where: (p, { eq: e }) => e(p.id, ctx.profile.id) }),
      this.settingsSnapshot(),
    ]);
    if (!profileRow) throw new AppError(403, ErrorCodes.profileRequired, 'Select a profile first');

    const candidates = await this.candidateFiles(title, episode, body.mediaFileId);
    const subsByFile = await this.externalSubtitlesFor(candidates.map((f) => f.id));
    const prefs = { audioLanguage: profileRow.audioLanguage, subtitleLanguage: profileRow.subtitleLanguage, uiLanguage: profileRow.language };
    const choice = await this.chooseFile(candidates, subsByFile, {
      caps: body.capabilities,
      planMaxQuality: ctx.entitlements.maxQuality,
      requestedMaxQuality: body.maxQuality ?? null,
      audioStreamIndex: body.audioStreamIndex,
      subtitle: body.subtitle,
      prefs,
      hwAccel: cfg.hwAccel,
      hevcOutput: cfg.hevcOutput,
      alwaysTranscode: cfg.alwaysTranscode,
    });
    const { file, tracks } = choice;
    let { decision } = choice;
    decision = await this.confirmDirectStream(file, decision, cfg.segmentSeconds, () =>
      this.decide({ ...choice.input, disableDirectStream: true }, cfg.hwAccel),
    );
    if (decision.method !== 'direct_play' && !file.durationMs) {
      throw new AppError(415, ErrorCodes.unsupportedMedia, 'The duration of this file is unknown, it can only be played directly');
    }

    const durationMs = file.durationMs ?? 0;
    const [progress] = await this.db
      .select()
      .from(watchProgress)
      .where(
        and(
          eq(watchProgress.profileId, ctx.profile.id),
          eq(watchProgress.titleId, title.id),
          episode ? eq(watchProgress.episodeId, episode.id) : isNull(watchProgress.episodeId),
        ),
      )
      .limit(1);
    const resume = body.startPositionMs ?? (progress && !progress.completed ? progress.positionMs : 0);
    const startPositionMs = clampPosition(resume, durationMs);

    const stored: StoredDecision = {
      ...decision,
      generation: 0,
      segmentSeconds: cfg.segmentSeconds,
      startPositionMs,
      audioStreamIndex: choice.audio?.index ?? null,
      subtitle: choice.subtitle ? { kind: choice.subtitle.kind, id: choice.subtitle.id } : null,
      requestedMaxQuality: body.maxQuality ?? null,
      planMaxQuality: ctx.entitlements.maxQuality,
      hwAccel: cfg.hwAccel,
      preset: cfg.preset,
    };

    const now = new Date();
    const fresh = new Date(now.getTime() - cfg.heartbeatTimeoutSeconds * 1000);
    const { sessionId, replaced } = await this.db.transaction(async (tx) => {
      // Serialise starts per account (stream slots) and globally for transcodes (transcoder slots).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`playback:user:${ctx.userId}`}))`);
      if (decision.method === 'transcode') await tx.execute(sql`select pg_advisory_xact_lock(hashtext('playback:transcode'))`);

      // A new start on the same device replaces that device's previous stream.
      const replacedRows = await tx
        .update(playbackSessions)
        .set({ endedAt: now, state: 'ended', endReason: 'replaced' })
        .where(and(eq(playbackSessions.userId, ctx.userId), eq(playbackSessions.deviceId, ctx.deviceId), isNull(playbackSessions.endedAt)))
        .returning({ id: playbackSessions.id });
      await this.writeHistory(tx, replacedRows.map((r) => r.id));

      const active = await tx
        .select({ deviceName: devices.name, profileName: profiles.name, titleName: titles.title })
        .from(playbackSessions)
        .innerJoin(profiles, eq(profiles.id, playbackSessions.profileId))
        .innerJoin(titles, eq(titles.id, playbackSessions.titleId))
        .leftJoin(devices, eq(devices.id, playbackSessions.deviceId))
        .where(and(eq(playbackSessions.userId, ctx.userId), isNull(playbackSessions.endedAt), gt(playbackSessions.lastHeartbeatAt, fresh)))
        .orderBy(desc(playbackSessions.startedAt));
      if (active.length >= ctx.entitlements.maxStreams) {
        throw new AppError(
          409,
          ErrorCodes.streamLimitReached,
          `Your plan allows ${ctx.entitlements.maxStreams} simultaneous stream${ctx.entitlements.maxStreams === 1 ? '' : 's'}`,
          { maxStreams: ctx.entitlements.maxStreams, activeSessions: active },
        );
      }
      if (decision.method === 'transcode') await this.assertTranscodeCapacity(tx, fresh, cfg.maxConcurrent);

      const [row] = await tx
        .insert(playbackSessions)
        .values({
          userId: ctx.userId,
          profileId: ctx.profile.id,
          deviceId: ctx.deviceId,
          mediaFileId: file.id,
          titleId: title.id,
          episodeId: episode?.id ?? null,
          method: decision.method,
          quality: decision.quality,
          decision: stored as unknown as Record<string, unknown>,
          clientInfo: { capabilities: body.capabilities },
          state: 'starting',
          positionMs: startPositionMs,
          ip: ctx.ip,
          startedAt: now,
          lastHeartbeatAt: now,
        })
        .returning({ id: playbackSessions.id });
      return { sessionId: row!.id, replaced: replacedRows.map((r) => r.id) };
    }).catch((err: unknown) => {
      // E.g. the device was signed out (its row deleted) between authentication and the insert: 401, not 500.
      throw playbackRaceError(err) ?? err;
    });
    for (const id of replaced) await this.releaseStream(id);

    const token = await this.deps.tokens.signStream({ sub: ctx.userId, psid: sessionId });
    const nextEpisode = episode ? await nextEpisodeAfter(this.db, title.id, episode) : null;
    return this.buildInfo({
      sessionId,
      token,
      file,
      title,
      episode,
      stored,
      tracks,
      progress: progress ?? null,
      nextEpisode,
      uiLanguage: prefs.uiLanguage,
      startPositionMs,
    });
  }

  // ==========================================================================================================
  // Heartbeat / stop / switch
  // ==========================================================================================================

  async progress(userId: string, sessionId: string, body: PlaybackProgressRequest): Promise<PlaybackProgressResponse> {
    const session = await this.ownedSession(userId, sessionId);
    // An ended session no longer writes progress (a replaced player must not overwrite its successor's).
    if (session.endedAt) return { ok: true, stop: { reason: session.endReason ?? 'stopped' } };
    const entitlements = await this.deps.entitlements.getForUser(userId);
    if (!entitlements.active) {
      await this.saveProgress(session, body.positionMs, { untouchedSince: session.lastHeartbeatAt });
      await this.endSessions(eq(playbackSessions.id, session.id), 'subscription_ended');
      return { ok: true, stop: { reason: 'subscription_ended' } };
    }
    const cfg = await this.settingsSnapshot();
    const now = new Date();
    const clientInfo = { ...session.clientInfo, ...(body.bandwidthKbps !== undefined ? { bandwidthKbps: body.bandwidthKbps } : {}) };
    // Slot check + heartbeat in one transaction: a revived stale session holds the account lock until its new
    // lastHeartbeatAt is committed, so a concurrent start() cannot take the same slot.
    const outcome = await this.db.transaction(async (tx) => {
      const refused = await this.checkStreamSlot(tx, session, entitlements, cfg, now);
      if (refused) return { refused, updated: false };
      const rows = await tx
        .update(playbackSessions)
        .set({
          positionMs: body.positionMs,
          state: body.state satisfies PlaybackState,
          lastHeartbeatAt: now,
          watchedMs: sql`${playbackSessions.watchedMs} + ${watchedDeltaSql(body.positionMs, now)}`,
          clientInfo,
        })
        .where(and(eq(playbackSessions.id, session.id), isNull(playbackSessions.endedAt)))
        .returning({ id: playbackSessions.id });
      return { refused: null, updated: rows.length > 0 };
    });
    if (outcome.refused) {
      // E.g. a phone waking up after the TV took its slot on the same title: the TV's newer resume point wins.
      await this.saveProgress(session, body.positionMs, { threshold: cfg.completedThreshold, untouchedSince: session.lastHeartbeatAt });
      await this.endSessions(eq(playbackSessions.id, session.id), outcome.refused);
      return { ok: true, stop: { reason: outcome.refused } };
    }
    if (!outcome.updated) {
      // Ended concurrently (admin kill, reaper, replaced by a new stream on this device ...).
      const [row] = await this.db
        .select({ endReason: playbackSessions.endReason })
        .from(playbackSessions)
        .where(eq(playbackSessions.id, session.id));
      if (row?.endReason !== 'replaced') {
        await this.saveProgress(session, body.positionMs, { threshold: cfg.completedThreshold, untouchedSince: session.lastHeartbeatAt });
      }
      return { ok: true, stop: { reason: row?.endReason ?? 'stopped' } };
    }
    await this.saveProgress(session, body.positionMs, { threshold: cfg.completedThreshold, at: now });
    return { ok: true };
  }

  async stop(userId: string, sessionId: string, positionMs: number): Promise<StopPlaybackResponse> {
    const session = await this.ownedSession(userId, sessionId);
    // The final position is kept even when an admin/timeout ended the session first — except for a session
    // replaced by a newer stream on the same device, whose resume point belongs to the newer session (and
    // saveProgress never lets an ended session overwrite progress another session saved after its last heartbeat).
    if (session.endReason !== 'replaced') await this.saveProgress(session, positionMs);
    if (!session.endedAt) {
      await this.db
        .update(playbackSessions)
        .set({ positionMs, watchedMs: sql`${playbackSessions.watchedMs} + ${watchedDeltaSql(positionMs, new Date())}` })
        .where(and(eq(playbackSessions.id, session.id), isNull(playbackSessions.endedAt)));
      await this.endSessions(eq(playbackSessions.id, session.id), 'stopped');
    }
    let nextEpisode: NextEpisode | null = null;
    if (session.episodeId) {
      const [ep] = await this.db.select().from(episodes).where(eq(episodes.id, session.episodeId));
      if (ep) nextEpisode = await nextEpisodeAfter(this.db, session.titleId, ep);
    }
    return { ok: true, nextEpisode };
  }

  async switchStream(ctx: { userId: string; entitlements: Entitlements }, sessionId: string, body: SwitchPlaybackRequest): Promise<PlaybackInfo> {
    const session = await this.ownedSession(ctx.userId, sessionId);
    if (session.endedAt) throw new AppError(410, ErrorCodes.streamEnded, 'This playback session has ended');
    const stored = session.decision as unknown as StoredDecision;
    const profileRow = await this.db.query.profiles.findFirst({ where: (p, { eq: e }) => e(p.id, session.profileId) });
    if (!profileRow) throw errors.notFound('Profile');
    const viewer: Viewer = {
      profileId: profileRow.id,
      maxMaturity: profileRow.maturityLevel,
      libraryIds: ctx.entitlements.libraryIds,
      isKids: profileRow.isKids,
    };
    const title = await this.loadTitleForViewer(session.titleId, viewer);
    const [row] = await this.db.select().from(mediaFiles).where(eq(mediaFiles.id, session.mediaFileId));
    // Same rule as file selection at start: a rescan may have found the file gone or unreadable since.
    if (!row || row.isMissing || row.probeError !== null) throw errors.notFound('Media file');
    const realPath = await this.confinedPath(row.path, { mediaFileId: row.id, sessionId });
    if (!realPath) throw errors.notFound('Media file');
    const file: MediaFileRow = { ...row, path: realPath };
    const episode = session.episodeId ? ((await this.db.query.episodes.findFirst({ where: (e, { eq: q }) => q(e.id, session.episodeId!) })) ?? null) : null;
    const subs = (await this.externalSubtitlesFor([file.id])).get(file.id) ?? [];
    const caps = (session.clientInfo as { capabilities: ClientCapabilities }).capabilities;
    const cfg = await this.settingsSnapshot();
    const requestedMaxQuality = body.maxQuality ?? stored.requestedMaxQuality;
    const evaluated = this.evaluate(file, subs, {
      caps,
      planMaxQuality: ctx.entitlements.maxQuality,
      requestedMaxQuality,
      audioStreamIndex: body.audioStreamIndex ?? stored.audioStreamIndex ?? undefined,
      subtitle: body.subtitle === undefined ? stored.subtitle : body.subtitle,
      prefs: { audioLanguage: profileRow.audioLanguage, subtitleLanguage: profileRow.subtitleLanguage, uiLanguage: profileRow.language },
      hwAccel: cfg.hwAccel,
      hevcOutput: cfg.hevcOutput,
      alwaysTranscode: cfg.alwaysTranscode,
    });
    let decision = evaluated.decision;
    decision = await this.confirmDirectStream(file, decision, stored.segmentSeconds, () =>
      this.decide({ ...evaluated.input, disableDirectStream: true }, cfg.hwAccel),
    );
    const startPositionMs = clampPosition(body.positionMs, file.durationMs ?? 0);
    const next: StoredDecision = {
      ...decision,
      generation: (stored.generation ?? 0) + 1,
      segmentSeconds: stored.segmentSeconds ?? cfg.segmentSeconds,
      startPositionMs,
      audioStreamIndex: evaluated.audio?.index ?? null,
      subtitle: evaluated.subtitle ? { kind: evaluated.subtitle.kind, id: evaluated.subtitle.id } : null,
      requestedMaxQuality,
      planMaxQuality: ctx.entitlements.maxQuality,
      hwAccel: cfg.hwAccel,
      preset: cfg.preset,
    };
    const now = new Date();
    const refused = await this.db.transaction(async (tx) => {
      // A switch also refreshes the heartbeat: a stale session must win its slot back like a heartbeat would.
      const reason = await this.checkStreamSlot(tx, session, ctx.entitlements, cfg, now);
      if (reason) return reason;
      if (decision.method === 'transcode' && session.method !== 'transcode') {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('playback:transcode'))`);
        await this.assertTranscodeCapacity(tx, new Date(now.getTime() - cfg.heartbeatTimeoutSeconds * 1000), cfg.maxConcurrent);
      }
      // Row lock + re-read: concurrent switches get distinct generations (variant names are per generation).
      const [current] = await tx
        .select({ decision: playbackSessions.decision })
        .from(playbackSessions)
        .where(and(eq(playbackSessions.id, session.id), isNull(playbackSessions.endedAt)))
        .for('update');
      if (!current) throw new AppError(410, ErrorCodes.streamEnded, 'This playback session has ended');
      next.generation = ((current.decision as Partial<StoredDecision>).generation ?? 0) + 1;
      await tx
        .update(playbackSessions)
        .set({
          method: decision.method,
          quality: decision.quality,
          decision: next as unknown as Record<string, unknown>,
          positionMs: startPositionMs,
          lastHeartbeatAt: now,
        })
        .where(eq(playbackSessions.id, session.id));
      return null;
    });
    if (refused) {
      await this.endSessions(eq(playbackSessions.id, session.id), refused);
      throw refused === ErrorCodes.transcodeLimitReached
        ? new AppError(503, ErrorCodes.transcodeLimitReached, 'The server is busy transcoding other streams; this stream was stopped')
        : new AppError(409, ErrorCodes.streamLimitReached, 'Your plan’s simultaneous streams are in use; this stream was stopped');
    }
    await this.releaseStream(session.id);

    const token = await this.deps.tokens.signStream({ sub: ctx.userId, psid: session.id });
    const [progress] = await this.db
      .select()
      .from(watchProgress)
      .where(
        and(
          eq(watchProgress.profileId, session.profileId),
          eq(watchProgress.titleId, session.titleId),
          episode ? eq(watchProgress.episodeId, episode.id) : isNull(watchProgress.episodeId),
        ),
      )
      .limit(1);
    return this.buildInfo({
      sessionId: session.id,
      token,
      file,
      title,
      episode,
      stored: next,
      tracks: evaluated.tracks,
      progress: progress ?? null,
      nextEpisode: episode ? await nextEpisodeAfter(this.db, title.id, episode) : null,
      uiLanguage: profileRow.language,
      startPositionMs,
    });
  }

  // ==========================================================================================================
  // Next episode / offline sync
  // ==========================================================================================================

  async next(profile: RequestProfile, entitlements: Entitlements, titleId: string, episodeId?: string): Promise<NextEpisode | null> {
    const title = await this.loadTitleForViewer(titleId, this.viewer(profile, entitlements));
    if (title.type !== 'show') return null;
    if (episodeId) {
      const [ep] = await this.db.select().from(episodes).where(and(eq(episodes.id, episodeId), eq(episodes.titleId, title.id)));
      if (!ep) throw errors.notFound('Episode');
      return nextEpisodeAfter(this.db, title.id, ep);
    }
    const up = await nextUpEpisode(this.db, profile.id, title.id);
    return up ? toNextEpisode(up) : null;
  }

  /** Offline progress sync: newest wins (a server-side update newer than `watchedAt` is kept). */
  async syncOffline(profile: RequestProfile, entitlements: Entitlements, items: OfflineProgressItem[]): Promise<number> {
    if (items.length === 0) return 0;
    const viewer = this.viewer(profile, entitlements);
    const titleIds = [...new Set(items.map((i) => i.titleId))];
    const episodeIds = [...new Set(items.map((i) => i.episodeId).filter((e): e is string => !!e))];
    const [visible, eps, threshold] = await Promise.all([
      this.db
        .select({ id: titles.id, type: titles.type })
        .from(titles)
        .innerJoin(libraries, eq(libraries.id, titles.libraryId))
        .where(and(inArray(titles.id, titleIds), ...titleVisibility(viewer))),
      episodeIds.length
        ? this.db.select({ id: episodes.id, titleId: episodes.titleId, creditsStartMs: episodes.creditsStartMs }).from(episodes).where(inArray(episodes.id, episodeIds))
        : Promise.resolve([]),
      this.deps.settings.get('playback.completedThreshold'),
    ]);
    const typeById = new Map(visible.map((t) => [t.id, t.type]));
    const epById = new Map(eps.map((e) => [e.id, e]));

    // Keep the newest entry per item (one upsert statement cannot touch a row twice).
    const newest = new Map<string, OfflineProgressItem & { at: Date; credits: number | null }>();
    for (const item of items) {
      const type = typeById.get(item.titleId);
      if (!type) continue;
      const episodeId = item.episodeId ?? null;
      let credits: number | null = null;
      if (type === 'show') {
        const ep = episodeId ? epById.get(episodeId) : undefined;
        if (!ep || ep.titleId !== item.titleId) continue;
        credits = ep.creditsStartMs;
      } else if (episodeId) continue;
      const at = new Date(item.watchedAt);
      if (at.getTime() > Date.now() + 5 * 60_000) continue; // clock skew guard: ignore entries from the future
      const key = `${item.titleId}:${episodeId ?? ''}`;
      const prev = newest.get(key);
      if (!prev || prev.at < at) newest.set(key, { ...item, episodeId, at, credits });
    }
    const rows = [...newest.values()].map((i) => ({
      profileId: profile.id,
      titleId: i.titleId,
      episodeId: i.episodeId ?? null,
      positionMs: Math.min(i.positionMs, i.durationMs || i.positionMs),
      durationMs: i.durationMs,
      completed: isCompleted(i.positionMs, i.durationMs, threshold, i.credits),
      hiddenFromContinue: false,
      watchedAt: null as Date | null,
      updatedAt: i.at,
    }));
    for (const r of rows) if (r.completed) r.watchedAt = r.updatedAt;
    if (rows.length === 0) return 0;
    await this.db
      .insert(watchProgress)
      .values(rows)
      .onConflictDoUpdate({
        target: [watchProgress.profileId, watchProgress.titleId, watchProgress.episodeId],
        set: {
          positionMs: sql`excluded.position_ms`,
          durationMs: sql`excluded.duration_ms`,
          completed: sql`excluded.completed`,
          hiddenFromContinue: sql`false`,
          watchedAt: sql`case when excluded.completed then excluded.updated_at else ${watchProgress.watchedAt} end`,
          updatedAt: sql`excluded.updated_at`,
        },
        setWhere: sql`${watchProgress.updatedAt} < excluded.updated_at`,
      });

    // Completed offline viewings count as history (idempotent per item + timestamp).
    const done = rows.filter((r) => r.completed);
    if (done.length) {
      const values = sql.join(
        done.map((r) => sql`(${r.profileId}::uuid, ${r.titleId}::uuid, ${r.episodeId}::uuid, ${r.durationMs}::int, ${r.updatedAt.toISOString()}::timestamptz)`),
        sql`, `,
      );
      await this.db.execute(sql`
        insert into ${watchHistory} (profile_id, title_id, episode_id, watched_ms, watched_at)
        select v.profile_id, v.title_id, v.episode_id, v.watched_ms, v.watched_at
        from (values ${values}) as v(profile_id, title_id, episode_id, watched_ms, watched_at)
        where not exists (
          select 1 from ${watchHistory} h
          where h.profile_id = v.profile_id and h.title_id = v.title_id
            and h.episode_id is not distinct from v.episode_id and h.watched_at = v.watched_at
        )`);
    }
    return rows.length;
  }

  // ==========================================================================================================
  // PlaybackService (cross-module) + background reaping
  // ==========================================================================================================

  async activeSessions(userId?: string): Promise<ActiveSessionInfo[]> {
    const timeout = await this.deps.settings.get('playback.heartbeatTimeoutSeconds');
    const fresh = new Date(Date.now() - timeout * 1000);
    const conds: SQL[] = [isNull(playbackSessions.endedAt), gt(playbackSessions.lastHeartbeatAt, fresh)];
    if (userId) conds.push(eq(playbackSessions.userId, userId));
    const rows = await this.db
      .select({
        s: playbackSessions,
        userEmail: users.email,
        profileName: profiles.name,
        deviceName: devices.name,
        platform: devices.platform,
        titleName: titles.title,
        seasonNumber: episodes.seasonNumber,
        episodeNumber: episodes.episodeNumber,
        episodeName: episodes.name,
        durationMs: mediaFiles.durationMs,
      })
      .from(playbackSessions)
      .innerJoin(users, eq(users.id, playbackSessions.userId))
      .innerJoin(profiles, eq(profiles.id, playbackSessions.profileId))
      .innerJoin(titles, eq(titles.id, playbackSessions.titleId))
      .innerJoin(mediaFiles, eq(mediaFiles.id, playbackSessions.mediaFileId))
      .leftJoin(devices, eq(devices.id, playbackSessions.deviceId))
      .leftJoin(episodes, eq(episodes.id, playbackSessions.episodeId))
      .where(and(...conds))
      .orderBy(desc(playbackSessions.startedAt));
    return rows.map((r) => {
      const d = r.s.decision as unknown as Partial<StoredDecision>;
      const live = this.deps.manager.info(r.s.id);
      const hls = r.s.method !== 'direct_play';
      return {
        id: r.s.id,
        userId: r.s.userId,
        userEmail: r.userEmail,
        profileId: r.s.profileId,
        profileName: r.profileName,
        deviceName: r.deviceName,
        platform: r.platform,
        titleId: r.s.titleId,
        titleName: r.titleName,
        episodeId: r.s.episodeId,
        episodeLabel:
          r.seasonNumber !== null && r.episodeNumber !== null ? `${episodeLabel(r.seasonNumber, r.episodeNumber)} · ${r.episodeName ?? ''}`.trim() : null,
        method: r.s.method,
        quality: r.s.quality,
        state: r.s.state,
        positionMs: r.s.positionMs,
        durationMs: r.durationMs,
        ip: r.s.ip,
        startedAt: r.s.startedAt.toISOString(),
        lastHeartbeatAt: r.s.lastHeartbeatAt.toISOString(),
        transcode: hls
          ? {
              videoCodec: d.video
                ? d.video.action === 'copy'
                  ? `copy (${d.video.codec})`
                  : // What the encoder really produces (an HEVC stream may have fallen back to H.264).
                    live && live.videoCodec !== 'copy'
                    ? live.videoCodec
                    : d.video.codec
                : null,
              audioCodec: d.audio ? (d.audio.action === 'copy' ? `copy (${d.audio.codec})` : d.audio.codec) : null,
              hwAccel: r.s.method === 'transcode' ? (live?.hwAccel ?? d.hwAccel ?? null) : null,
              speed: live?.speed ?? null,
            }
          : null,
      };
    });
  }

  async stopSession(sessionId: string, reason: string): Promise<void> {
    await this.endSessions(eq(playbackSessions.id, sessionId), reason);
  }

  async stopUserSessions(userId: string, reason: string): Promise<void> {
    await this.endSessions(eq(playbackSessions.userId, userId), reason);
  }

  /**
   * Ends sessions whose heartbeat is older than `playback.heartbeatTimeoutSeconds` (returns how many), and
   * releases transcoders whose session vanished or ended elsewhere (e.g. the account was deleted).
   */
  async reap(): Promise<number> {
    const timeout = await this.deps.settings.get('playback.heartbeatTimeoutSeconds');
    const ended = await this.endSessions(lt(playbackSessions.lastHeartbeatAt, new Date(Date.now() - timeout * 1000)), 'timeout');
    // Encoders and cached stream plans of sessions that are gone (cascade-deleted with their account/profile/title)
    // or were ended by another path never pass through endSessions().
    const held = [...new Set([...this.deps.manager.sessionIds(), ...[...this.plans.keys()].map((k) => k.slice(0, k.indexOf(':')))])];
    if (held.length) {
      const live = await this.db
        .select({ id: playbackSessions.id })
        .from(playbackSessions)
        .where(and(inArray(playbackSessions.id, held), isNull(playbackSessions.endedAt)));
      const keep = new Set(live.map((r) => r.id));
      for (const id of held) if (!keep.has(id)) await this.releaseStream(id);
    }
    return ended;
  }

  /** Ends matching active sessions atomically (one writer wins), writes history, kills their transcoders. */
  private async endSessions(where: SQL, reason: string): Promise<number> {
    const ended = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(playbackSessions)
        .set({ endedAt: new Date(), state: 'ended', endReason: reason })
        .where(and(where, isNull(playbackSessions.endedAt)))
        .returning({ id: playbackSessions.id });
      await this.writeHistory(tx, rows.map((r) => r.id));
      return rows.map((r) => r.id);
    });
    for (const id of ended) await this.releaseStream(id);
    if (ended.length) this.deps.log.debug({ sessions: ended.length, reason }, 'playback sessions ended');
    return ended.length;
  }

  /** watch_history rows for ended sessions that watched ≥ 5 min or ≥ 50% of the runtime. */
  private async writeHistory(tx: DbOrTx, sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const ids = sql.join(sessionIds.map((id) => sql`${id}::uuid`), sql`, `);
    await tx.execute(sql`
      insert into ${watchHistory} (profile_id, title_id, episode_id, watched_ms, watched_at)
      select ps.profile_id, ps.title_id, ps.episode_id, ps.watched_ms, coalesce(ps.ended_at, now())
      from ${playbackSessions} ps
      join ${mediaFiles} mf on mf.id = ps.media_file_id
      where ps.id in (${ids})
        and (ps.watched_ms >= ${HISTORY_MIN_WATCHED_MS}
             or (coalesce(mf.duration_ms, 0) > 0 and ps.watched_ms >= mf.duration_ms * 0.5))`);
  }

  private async releaseStream(sessionId: string): Promise<void> {
    for (const key of this.plans.keys()) if (key.startsWith(`${sessionId}:`)) this.plans.delete(key);
    try {
      await this.deps.manager.stopSession(sessionId);
    } catch (err) {
      this.deps.log.warn({ err, sessionId }, 'failed to stop transcoder');
    }
  }

  // ==========================================================================================================
  // Stream access (GET /stream/...)
  // ==========================================================================================================

  /** Verifies a stream token for a session: 401 invalid/expired, 403 other session/user, 410 ended. */
  async authorizeStream(sessionId: string, token: string): Promise<StreamSession> {
    let claims;
    try {
      claims = await this.deps.tokens.verifyStream(token);
    } catch {
      throw errors.unauthorized('Stream token is invalid or expired');
    }
    if (claims.psid !== sessionId) throw errors.forbidden('Stream token does not belong to this session');
    const [row] = await this.db
      .select({ session: playbackSessions, media: mediaFiles })
      .from(playbackSessions)
      .innerJoin(mediaFiles, eq(mediaFiles.id, playbackSessions.mediaFileId))
      .where(eq(playbackSessions.id, sessionId));
    if (!row) throw errors.notFound('Playback session');
    if (row.session.userId !== claims.sub) throw errors.forbidden('Stream token does not belong to this session');
    if (row.session.endedAt) throw new AppError(410, ErrorCodes.streamEnded, 'This playback session has ended');
    // Every /stream route opens the file (direct play, remux, transcode, subtitle extraction) by this real path.
    const realPath = await this.confinedPath(row.media.path, { mediaFileId: row.media.id, sessionId });
    if (!realPath) throw errors.notFound('Media file');
    return { session: row.session, media: { ...row.media, path: realPath }, decision: row.session.decision as unknown as StoredDecision };
  }

  /** HLS plan for the session's current generation (cached; remux layouts need the keyframe index). */
  async streamPlan(s: StreamSession): Promise<StreamPlan> {
    const d = s.decision;
    if (s.session.method === 'direct_play') throw errors.notFound('Stream');
    const key = `${s.session.id}:${d.generation}`;
    const cached = this.plans.get(key);
    if (cached) return cached;
    const durationSec = (s.media.durationMs ?? 0) / 1000;
    let segments: Segment[];
    const mode = s.session.method === 'direct_stream' ? 'remux' : 'transcode';
    if (mode === 'remux') {
      const kf = await this.deps.keyframes.get({ id: s.media.id, path: s.media.path, sizeBytes: s.media.sizeBytes, mtimeMs: s.media.mtimeMs });
      segments = keyframeSegments(kf, durationSec, d.segmentSeconds);
    } else {
      segments = uniformSegments(durationSec, d.segmentSeconds);
    }
    const plan: StreamPlan = {
      sessionId: s.session.id,
      generation: d.generation,
      variant: variantName(d.generation),
      mode,
      input: s.media.path,
      sourceContainer: d.sourceContainer,
      segments,
      segmentSeconds: d.segmentSeconds,
      video: d.video,
      audio: d.audio,
      hwAccel: d.hwAccel,
      preset: d.preset,
      // Sessions stored before fMP4 support have no format: MPEG-TS.
      segmentFormat: mode === 'transcode' ? (d.hlsSegmentFormat ?? 'mpegts') : 'mpegts',
      initialSegment: Math.min(Math.max(0, segments.length - 1), Math.floor((d.startPositionMs ?? 0) / 1000 / d.segmentSeconds)),
    };
    this.plans.set(key, plan);
    return plan;
  }

  /** Subtitle track of a session's media file (embedded text stream or sidecar). */
  async subtitleTrack(s: StreamSession, trackId: string): Promise<SubtitleTrackInfo> {
    const subs = (await this.externalSubtitlesFor([s.media.id])).get(s.media.id) ?? [];
    const track = subtitleTracks(s.media.subtitleStreams, subs, 'en').find((t) => t.id === trackId);
    if (!track) throw errors.notFound('Subtitle track');
    if (!track.isText) throw errors.notFound('Subtitle track (image subtitles are burned in)');
    if (!track.external) return track;
    const realPath = await this.confinedPath(track.external.path, { subtitleId: track.external.id, sessionId: s.session.id });
    if (!realPath) throw errors.notFound('Subtitle track');
    return { ...track, external: { ...track.external, path: realPath } };
  }

  // ==========================================================================================================
  // Helpers
  // ==========================================================================================================

  private viewer(profile: RequestProfile, entitlements: Entitlements): Viewer {
    return { profileId: profile.id, maxMaturity: profile.maturityLevel, libraryIds: entitlements.libraryIds, isKids: profile.isKids };
  }

  private async settingsSnapshot() {
    const s = await this.deps.settings.getMany([
      'transcoding.segmentSeconds',
      'transcoding.maxConcurrent',
      'transcoding.hwAccel',
      'transcoding.preset',
      'transcoding.allowHevcOutput',
      'transcoding.alwaysTranscode',
      'transcoding.alwaysTranscodeMaxQuality',
      'playback.heartbeatTimeoutSeconds',
      'playback.completedThreshold',
    ] as const);
    const hwAccel = s['transcoding.hwAccel'] as HwAccel;
    return {
      segmentSeconds: s['transcoding.segmentSeconds'],
      maxConcurrent: s['transcoding.maxConcurrent'],
      hwAccel,
      hevcOutput: canEncodeHevc(s['transcoding.allowHevcOutput'], hwAccel),
      alwaysTranscode: s['transcoding.alwaysTranscode'] ? { maxQuality: s['transcoding.alwaysTranscodeMaxQuality'] as Quality } : null,
      preset: s['transcoding.preset'],
      heartbeatTimeoutSeconds: s['playback.heartbeatTimeoutSeconds'],
      completedThreshold: s['playback.completedThreshold'],
    };
  }

  /** 404 unknown/hidden, 403 `content_not_in_plan` / `maturity_restricted`, then the shared visibility predicate. */
  private async loadTitleForViewer(titleId: string, viewer: Viewer): Promise<TitleRow> {
    const [row] = await this.db
      .select({ title: titles, libraryEnabled: libraries.isEnabled })
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(eq(titles.id, titleId))
      .limit(1);
    if (!row || row.title.isHidden || !row.libraryEnabled) throw errors.notFound('Title');
    if (viewer.libraryIds !== null && !viewer.libraryIds.includes(row.title.libraryId)) {
      throw errors.forbidden('This title is not included in your plan', ErrorCodes.contentNotInPlan);
    }
    if (row.title.maturityLevel > viewer.maxMaturity) {
      throw errors.forbidden('This title is not available for this profile', ErrorCodes.maturityRestricted);
    }
    // Scheduled release ("coming soon"): a clear refusal with the date, not a 404.
    if (row.title.availableFrom && row.title.availableFrom.getTime() > Date.now()) throw comingSoon(row.title.availableFrom);
    // Same predicate as the catalog (e.g. no playable media left); scheduled seasons are checked per episode.
    if (!(await isTitleVisible(this.db, titleId, viewer, { includeUpcoming: true }))) throw errors.notFound('Title');
    return row.title;
  }

  /** 403 `coming_soon` when the episode's season has a release date in the future. */
  private async assertSeasonReleased(ep: EpisodeRow): Promise<EpisodeRow> {
    const [season] = await this.db
      .select({ availableFrom: seasons.availableFrom, isHidden: seasons.isHidden })
      .from(seasons)
      .where(eq(seasons.id, ep.seasonId));
    // A season hidden by an admin does not exist for viewers.
    if (season?.isHidden) throw errors.notFound('Episode');
    if (season?.availableFrom && season.availableFrom.getTime() > Date.now()) throw comingSoon(season.availableFrom);
    return ep;
  }

  private async resolveEpisode(title: TitleRow, episodeId: string | undefined, profileId: string): Promise<EpisodeRow | null> {
    if (title.type === 'movie') {
      if (episodeId) throw errors.badRequest('Movies have no episodes');
      return null;
    }
    if (episodeId) {
      const [ep] = await this.db.select().from(episodes).where(and(eq(episodes.id, episodeId), eq(episodes.titleId, title.id)));
      if (!ep) throw errors.notFound('Episode');
      return this.assertSeasonReleased(ep);
    }
    const up = await nextUpEpisode(this.db, profileId, title.id);
    if (!up) {
      // Nothing playable yet because every season with files is scheduled: say when the first one comes out.
      const [next] = await this.db
        .select({ availableFrom: seasons.availableFrom })
        .from(seasons)
        .where(and(eq(seasons.titleId, title.id), eq(seasons.isHidden, false), sql`${seasons.availableFrom} > now()`))
        .orderBy(asc(seasons.availableFrom))
        .limit(1);
      if (next?.availableFrom) throw comingSoon(next.availableFrom);
      throw errors.notFound('Playable episode');
    }
    return this.assertSeasonReleased(up);
  }

  private async candidateFiles(title: TitleRow, episode: EpisodeRow | null, mediaFileId?: string): Promise<MediaFileRow[]> {
    const owner = episode
      ? eq(mediaFiles.episodeId, episode.id)
      : and(eq(mediaFiles.titleId, title.id), isNull(mediaFiles.episodeId));
    const rows = await this.db
      .select()
      .from(mediaFiles)
      // Files that vanished or that ffprobe could not read are never offered (their facts are unknown).
      .where(and(owner, eq(mediaFiles.isMissing, false), isNull(mediaFiles.probeError), ...(mediaFileId ? [eq(mediaFiles.id, mediaFileId)] : [])));
    if (rows.length === 0) throw errors.notFound('Media file');
    return rows;
  }

  private async externalSubtitlesFor(fileIds: string[]): Promise<Map<string, ExternalSubtitleRow[]>> {
    const out = new Map<string, ExternalSubtitleRow[]>();
    if (fileIds.length === 0) return out;
    const rows = await this.db.select().from(externalSubtitles).where(inArray(externalSubtitles.mediaFileId, fileIds));
    for (const r of rows) out.set(r.mediaFileId, [...(out.get(r.mediaFileId) ?? []), r]);
    return out;
  }

  private mediaFacts(f: MediaFileRow): MediaFacts {
    return {
      path: f.path,
      container: f.container,
      durationMs: f.durationMs,
      bitrate: f.bitrate,
      videoCodec: f.videoCodec,
      videoProfile: f.videoProfile,
      videoBitDepth: f.videoBitDepth,
      width: f.width,
      height: f.height,
      frameRate: f.frameRate,
      hdr: f.hdr,
      audioStreams: f.audioStreams,
      subtitleStreams: f.subtitleStreams,
    };
  }

  /**
   * `decidePlayback`, but without HEVC output once this server's hardware HEVC encoder has failed for such a
   * stream (the transcoder remembers broken combinations; HEVC is never encoded in software).
   */
  private decide(input: DecisionInput, hwAccel: HwAccel): PlaybackDecision {
    const decision = decidePlayback(input);
    if (decision.video.action === 'transcode' && decision.video.codec === 'hevc' && this.deps.manager.isHwBroken({ hwAccel, video: decision.video })) {
      return decidePlayback({ ...input, hevcOutput: false });
    }
    return decision;
  }

  /** Track selection + decision for one file. */
  private evaluate(
    file: MediaFileRow,
    externals: ExternalSubtitleRow[],
    o: {
      caps: ClientCapabilities;
      planMaxQuality: Quality;
      requestedMaxQuality: Quality | null;
      audioStreamIndex: number | undefined;
      subtitle: SubtitleSelection | null | undefined;
      prefs: { audioLanguage: string | null; subtitleLanguage: string | null; uiLanguage: string };
      hwAccel: HwAccel;
      /** Transcodes may be encoded to HEVC (see `canEncodeHevc`). */
      hevcOutput: boolean;
      /** `transcoding.alwaysTranscode` (with its quality cap), null when off. */
      alwaysTranscode: { maxQuality: Quality } | null;
    },
  ) {
    // A file probed before the demuxer whitelist existed may be a manifest (container "dash", "hls" …): its
    // URLs must not be fetched by the tools, nor handed to a player for direct play.
    if (!isSafeContainer(file.container)) {
      throw new AppError(415, ErrorCodes.unsupportedMedia, 'This file is not a supported video file');
    }
    const media = this.mediaFacts(file);
    const tracks = subtitleTracks(media.subtitleStreams, externals, o.prefs.uiLanguage);
    const audio = selectAudio(media.audioStreams, o.audioStreamIndex, o.prefs.audioLanguage);
    const subtitle = selectSubtitle(tracks, o.subtitle, o.prefs.subtitleLanguage, audio?.language ?? null);
    const input: DecisionInput = {
      media,
      caps: o.caps,
      planMaxQuality: o.planMaxQuality,
      requestedMaxQuality: o.requestedMaxQuality,
      audioStreamIndex: audio?.index ?? null,
      subtitle: toSubtitleChoice(subtitle),
      hevcOutput: o.hevcOutput,
      alwaysTranscode: o.alwaysTranscode,
    };
    let decision: PlaybackDecision;
    try {
      decision = this.decide(input, o.hwAccel);
    } catch (err) {
      if (err instanceof PlaybackNotSupportedError) throw new AppError(415, ErrorCodes.unsupportedMedia, err.message, { reasons: err.reasons });
      throw err;
    }
    return { file, tracks, audio, subtitle, input, decision };
  }

  /**
   * Picks the media file: an explicit one, else the best present file within the quality cap, preferring
   * direct play > direct stream > transcode, then the highest resolution (or the smallest one above the cap).
   */
  private async chooseFile(
    files: MediaFileRow[],
    subsByFile: Map<string, ExternalSubtitleRow[]>,
    o: Parameters<PlaybackModuleService['evaluate']>[2],
  ) {
    const cap = qualityBox(o.requestedMaxQuality && QUALITY_RANK[o.requestedMaxQuality] < QUALITY_RANK[o.planMaxQuality] ? o.requestedMaxQuality : o.planMaxQuality);
    const evaluated: Array<ReturnType<PlaybackModuleService['evaluate']>> = [];
    let firstError: unknown = null;
    for (const f of files) {
      try {
        evaluated.push(this.evaluate(f, subsByFile.get(f.id) ?? [], o));
      } catch (err) {
        firstError ??= err; // e.g. an explicit audio index that only exists in another version
      }
    }
    if (evaluated.length === 0) throw firstError ?? errors.notFound('Media file');
    const methodRank: Record<PlaybackMethod, number> = { direct_play: 0, direct_stream: 1, transcode: 2 };
    const fits = (f: MediaFileRow) => !f.height || (f.height <= cap.height * 1.01 + 8 && (f.width ?? 0) <= cap.width * 1.01 + 8);
    evaluated.sort((a, b) => {
      const fa = fits(a.file) ? 0 : 1;
      const fb = fits(b.file) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const m = methodRank[a.decision.method] - methodRank[b.decision.method];
      if (m !== 0) return m;
      const ha = a.file.height ?? 0;
      const hb = b.file.height ?? 0;
      if (ha !== hb) return fa === 0 ? hb - ha : ha - hb;
      return (b.file.bitrate ?? 0) - (a.file.bitrate ?? 0);
    });
    for (const e of evaluated) {
      const realPath = await this.confinedPath(e.file.path, { mediaFileId: e.file.id });
      if (!realPath) continue;
      try {
        await access(realPath, fsConstants.R_OK);
        // From here on (keyframe scan, stored plan) the file is opened by its real path.
        return { ...e, file: { ...e.file, path: realPath } };
      } catch {
        this.deps.log.warn({ mediaFileId: e.file.id, path: e.file.path }, 'media file is not readable');
      }
    }
    throw errors.notFound('Media file');
  }

  /**
   * Direct stream needs a usable keyframe index. Wait a little for a first-time scan (it continues in the
   * background for next time); fall back to transcoding when it is slow, fails, or keyframes are too sparse.
   */
  private async confirmDirectStream(
    file: MediaFileRow,
    decision: PlaybackDecision,
    segmentSeconds: number,
    fallback: () => PlaybackDecision,
  ): Promise<PlaybackDecision> {
    if (decision.method !== 'direct_stream') return decision;
    const src = { id: file.id, path: file.path, sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs };
    const scan = this.deps.keyframes.get(src);
    scan.catch((err) => this.deps.log.warn({ err, mediaFileId: file.id }, 'keyframe index failed'));
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      scan.catch(() => null),
      new Promise<'timeout'>((r) => {
        timer = setTimeout(() => r('timeout'), this.deps.keyframeWaitMs ?? 8_000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (result === 'timeout' || result === null) return fallback();
    const segments = keyframeSegments(result, (file.durationMs ?? 0) / 1000, segmentSeconds);
    const longest = Math.max(0, ...segments.map((s) => s.duration));
    if (segments.length === 0 || longest > Math.max(segmentSeconds * MAX_REMUX_SEGMENT_FACTOR, 20)) return fallback();
    return decision;
  }

  private async ownedSession(userId: string, sessionId: string): Promise<SessionRow> {
    const [row] = await this.db
      .select()
      .from(playbackSessions)
      .where(and(eq(playbackSessions.id, sessionId), eq(playbackSessions.userId, userId)));
    if (!row) throw errors.notFound('Playback session');
    return row;
  }

  /**
   * Upserts the resume point. `completed` once ≥ threshold of the runtime or past the credits; any playback
   * un-hides the title from Continue Watching (the profile is watching it again).
   */
  private async saveProgress(
    session: SessionRow,
    positionMs: number,
    o: {
      threshold?: number;
      /** `updated_at` to write. Heartbeats pass their own `lastHeartbeatAt` so `untouchedSince` can recognise them. */
      at?: Date;
      /**
       * Only overwrite an existing resume point last written at/before this instant. A session that is over (ended,
       * or refused its slot back) passes its last successful heartbeat: it may finalise its own resume point but
       * never clobber a newer one another session saved since (the phone that slept while the TV kept watching).
       * Defaults to `session.lastHeartbeatAt` for ended sessions, no condition for live ones.
       */
      untouchedSince?: Date | null;
    } = {},
  ): Promise<void> {
    // Nothing worth resuming yet (avoids 0% Continue Watching entries from a start-up heartbeat).
    if (positionMs < MIN_PROGRESS_MS) return;
    const [media] = await this.db
      .select({ durationMs: mediaFiles.durationMs, creditsStartMs: episodes.creditsStartMs })
      .from(mediaFiles)
      .leftJoin(episodes, eq(episodes.id, session.episodeId ?? sql`null`))
      .where(eq(mediaFiles.id, session.mediaFileId));
    const durationMs = media?.durationMs ?? 0;
    const pos = durationMs > 0 ? Math.min(positionMs, durationMs) : positionMs;
    const threshold = o.threshold ?? (await this.deps.settings.get('playback.completedThreshold'));
    const completed = isCompleted(pos, durationMs, threshold, media?.creditsStartMs ?? null);
    const now = o.at ?? new Date();
    const untouchedSince = o.untouchedSince === undefined ? (session.endedAt ? session.lastHeartbeatAt : null) : o.untouchedSince;
    const written = await this.db
      .insert(watchProgress)
      .values({
        profileId: session.profileId,
        titleId: session.titleId,
        episodeId: session.episodeId,
        positionMs: pos,
        durationMs,
        completed,
        hiddenFromContinue: false,
        watchedAt: completed ? now : null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [watchProgress.profileId, watchProgress.titleId, watchProgress.episodeId],
        set: {
          positionMs: pos,
          durationMs,
          completed,
          hiddenFromContinue: false,
          watchedAt: completed ? now : sql`${watchProgress.watchedAt}`,
          updatedAt: now,
        },
        ...(untouchedSince ? { setWhere: lte(watchProgress.updatedAt, untouchedSince) } : {}),
      })
      .returning({ id: watchProgress.id })
      .catch((err: unknown) => {
        // The profile / title / episode was deleted after the session was read: its playback row cascaded away
        // with it, so answer what the next heartbeat would (404), not a 500.
        throw playbackGoneError(err) ?? err;
      });
    if (written.length === 0) return;
    await this.db
      .update(watchProgress)
      .set({ hiddenFromContinue: false })
      .where(and(eq(watchProgress.profileId, session.profileId), eq(watchProgress.titleId, session.titleId), eq(watchProgress.hiddenFromContinue, true)));
  }

  /** Live transcode sessions server-wide (each holds one transcoder slot). */
  private async transcodesInUse(tx: DbOrTx, fresh: Date): Promise<number> {
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(playbackSessions)
      .where(and(isNull(playbackSessions.endedAt), gt(playbackSessions.lastHeartbeatAt, fresh), eq(playbackSessions.method, 'transcode')))) as [
      { n: number },
    ];
    return Number(n);
  }

  /**
   * Stream-slot rules for a session that is already running (heartbeat, switch). Returns the reason to stop it,
   * or null when it may continue:
   *  - stale (heartbeat older than the timeout but not reaped yet, e.g. the device slept): it only comes back while
   *    a stream slot — and for a transcode, a transcoder slot — is free. Takes the same advisory locks as start();
   *    the caller refreshes `lastHeartbeatAt` in the same transaction, so a concurrent start cannot take that slot.
   *  - live: when the plan no longer covers it (e.g. downgraded from 4 to 2 streams), the newest streams are
   *    stopped first — only sessions started before this one compete for its slot.
   */
  private async checkStreamSlot(
    tx: DbOrTx,
    session: SessionRow,
    entitlements: Entitlements,
    cfg: { heartbeatTimeoutSeconds: number; maxConcurrent: number },
    now: Date,
  ): Promise<string | null> {
    const fresh = new Date(now.getTime() - cfg.heartbeatTimeoutSeconds * 1000);
    const stale = session.lastHeartbeatAt.getTime() <= fresh.getTime();
    const competing: SQL[] = [
      eq(playbackSessions.userId, session.userId),
      ne(playbackSessions.id, session.id),
      isNull(playbackSessions.endedAt),
      gt(playbackSessions.lastHeartbeatAt, fresh),
    ];
    if (stale) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`playback:user:${session.userId}`}))`);
    } else {
      competing.push(
        or(
          lt(playbackSessions.startedAt, session.startedAt),
          and(eq(playbackSessions.startedAt, session.startedAt), lt(playbackSessions.id, session.id)),
        )!,
      );
    }
    const [{ n }] = (await tx.select({ n: count() }).from(playbackSessions).where(and(...competing))) as [{ n: number }];
    if (Number(n) >= entitlements.maxStreams) return ErrorCodes.streamLimitReached;
    if (stale && session.method === 'transcode') {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('playback:transcode'))`);
      if ((await this.transcodesInUse(tx, fresh)) >= cfg.maxConcurrent) return ErrorCodes.transcodeLimitReached;
    }
    return null;
  }

  private async assertTranscodeCapacity(tx: DbOrTx, fresh: Date, maxConcurrent: number): Promise<void> {
    if ((await this.transcodesInUse(tx, fresh)) >= maxConcurrent) {
      throw new AppError(503, ErrorCodes.transcodeLimitReached, 'The server is busy transcoding other streams, please try again shortly', {
        maxConcurrent,
      });
    }
  }

  /**
   * Real path of a media / sidecar file when it is inside MEDIA_ROOTS, else null. A symlink that escapes the
   * roots is logged as a warning (someone linked a file from elsewhere on the NAS into a library).
   */
  private async confinedPath(file: string, context: Record<string, unknown>): Promise<string | null> {
    const result = await resolveInMediaRoots(file, this.deps.config.mediaRoots);
    if (result.ok) return result.path;
    if (result.reason === 'outside_media_roots') {
      this.deps.log.warn({ ...context, path: file }, 'refusing to open a file whose real path is outside MEDIA_ROOTS');
    } else {
      this.deps.log.warn({ ...context, path: file }, 'media file is missing or not readable');
    }
    return null;
  }

  private buildInfo(o: {
    sessionId: string;
    token: string;
    file: MediaFileRow;
    title: TitleRow;
    episode: EpisodeRow | null;
    stored: StoredDecision;
    tracks: SubtitleTrackInfo[];
    progress: typeof watchProgress.$inferSelect | null;
    nextEpisode: NextEpisode | null;
    uiLanguage: string;
    startPositionMs: number;
  }): PlaybackInfo {
    const base = `${this.deps.apiPrefix}/stream/${o.sessionId}`;
    const q = `token=${encodeURIComponent(o.token)}`;
    const hls = o.stored.method !== 'direct_play';
    const ep = o.episode;
    return {
      sessionId: o.sessionId,
      method: o.stored.method,
      streamType: hls ? 'hls' : 'file',
      streamUrl: hls ? `${base}/master.m3u8?${q}&v=${o.stored.generation}` : `${base}/file?${q}`,
      mimeType: hls ? 'application/vnd.apple.mpegurl' : mimeForContainer(o.stored.sourceContainer),
      streamToken: o.token,
      mediaFileId: o.file.id,
      durationMs: o.file.durationMs ?? (ep?.runtimeMinutes ?? o.title.runtimeMinutes ?? 0) * 60_000,
      startPositionMs: o.startPositionMs,
      quality: o.stored.quality,
      title: { id: o.title.id, title: o.title.title, type: o.title.type, logo: o.title.logoKey, backdrop: o.title.backdropKey },
      episode: ep
        ? {
            id: ep.id,
            titleId: ep.titleId,
            seasonNumber: ep.seasonNumber,
            episodeNumber: ep.episodeNumber,
            name: ep.name,
            overview: ep.overview,
            airDate: ep.airDate,
            runtimeMinutes: ep.runtimeMinutes,
            still: ep.stillKey,
            available: true,
            progress: o.progress ? (o.progress.completed ? 1 : o.progress.durationMs > 0 ? Math.min(1, o.progress.positionMs / o.progress.durationMs) : 0) : null,
            positionMs: o.progress?.positionMs ?? null,
            completed: o.progress?.completed ?? false,
            label: episodeLabel(ep.seasonNumber, ep.episodeNumber),
          }
        : null,
      audioTracks: audioTracks(o.file.audioStreams, o.uiLanguage),
      subtitleTracks: o.tracks.map((t) => ({
        id: t.id,
        kind: t.kind,
        language: t.language,
        label: t.label,
        isForced: t.isForced,
        isHearingImpaired: t.isHearingImpaired,
        url: t.isText ? `${base}/subtitles/${encodeURIComponent(t.id)}.vtt?${q}` : null,
        requiresBurnIn: !t.isText,
      })),
      selectedAudioIndex: o.stored.audioStreamIndex,
      selectedSubtitleId: o.stored.subtitle?.id ?? null,
      markers: {
        introStartMs: ep?.introStartMs ?? null,
        introEndMs: ep?.introEndMs ?? null,
        creditsStartMs: ep?.creditsStartMs ?? null,
      },
      nextEpisode: o.nextEpisode,
      heartbeatIntervalMs: PLAYBACK_HEARTBEAT_INTERVAL_MS,
    };
  }
}

const QUALITY_RANK: Record<Quality, number> = { '480p': 0, '720p': 1, '1080p': 2, '2160p': 3 };

export const variantName = (generation: number): string => `v${generation}`;

/** Resume positions within the last 2s (or beyond the end) restart from the beginning. */
function clampPosition(positionMs: number, durationMs: number): number {
  if (durationMs <= 0) return Math.max(0, positionMs);
  if (positionMs >= durationMs - 2_000) return 0;
  return Math.max(0, positionMs);
}

