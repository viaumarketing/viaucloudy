import { and, eq, gte, inArray, isNull, ne, notExists, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ErrorCodes,
  REFRESH_COOKIE_NAME,
  TV_PLATFORMS,
  type AuthTokens,
  type MeUser,
  type Platform,
} from '@viaucloudy/contracts';
import { API_PREFIX } from '../../app';
import type { DbOrTx } from '../../db/client';
import { deviceCodes, devices, playbackSessions, sessions, users } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { ACCESS_TOKEN_TTL_SECONDS } from '../../lib/tokens';

/**
 * Refresh-token sessions.
 *
 * Every sign-in creates a `devices` row (the client installation) and a `sessions` row holding the SHA-256 of
 * an opaque refresh token. Refresh tokens are rotated on every use; the previous hash is kept so that a replay
 * of an already-rotated token (i.e. a stolen copy) revokes the whole session. Sessions slide: each refresh
 * pushes `expiresAt` out by the platform TTL (30 days, 90 days on TVs).
 */

export const SESSION_TTL_DAYS = 30;
export const TV_SESSION_TTL_DAYS = 90;
const DAY_MS = 86_400_000;

type UserRow = typeof users.$inferSelect;

export const isTvPlatform = (platform: string): boolean => (TV_PLATFORMS as readonly string[]).includes(platform);

/** Sliding session lifetime for a client platform. */
export const sessionTtlMs = (platform: string): number =>
  (isTvPlatform(platform) ? TV_SESSION_TTL_DAYS : SESSION_TTL_DAYS) * DAY_MS;

export const toMeUser = (u: UserRow): MeUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  createdAt: u.createdAt.toISOString(),
});

/** Request facts recorded on devices / sessions. */
export interface ClientContext {
  ip: string;
  userAgent: string | null;
  /** `X-Client: web` → the refresh token travels in an httpOnly cookie instead of JSON. */
  webMode: boolean;
}

export function clientContext(request: FastifyRequest): ClientContext {
  const ua = request.headers['user-agent'];
  return {
    ip: request.ip,
    userAgent: typeof ua === 'string' ? ua.slice(0, 512) : null,
    webMode: request.headers['x-client'] === 'web',
  };
}

export interface NewDevice {
  name: string;
  platform: Platform;
  appVersion?: string | null;
}

export interface IssuedSession {
  sessionId: string;
  deviceId: string;
  profileId: string | null;
  refreshToken: string;
  ttlMs: number;
}

/** Creates the device + session rows for a fresh sign-in (pass a transaction handle to make it atomic). */
export async function createSession(
  db: DbOrTx,
  input: { userId: string; device: NewDevice; profileId?: string | null; ctx: ClientContext },
): Promise<IssuedSession> {
  const now = new Date();
  const ttlMs = sessionTtlMs(input.device.platform);
  const refreshToken = randomToken();
  const [device] = await db
    .insert(devices)
    .values({
      userId: input.userId,
      name: input.device.name,
      platform: input.device.platform,
      appVersion: input.device.appVersion ?? null,
      lastSeenAt: now,
      lastIp: input.ctx.ip,
    })
    .returning({ id: devices.id });
  const [session] = await db
    .insert(sessions)
    .values({
      userId: input.userId,
      deviceId: device!.id,
      profileId: input.profileId ?? null,
      refreshTokenHash: sha256(refreshToken),
      expiresAt: new Date(now.getTime() + ttlMs),
      lastUsedAt: now,
      userAgent: input.ctx.userAgent,
      ip: input.ctx.ip,
    })
    .returning({ id: sessions.id });
  return { sessionId: session!.id, deviceId: device!.id, profileId: input.profileId ?? null, refreshToken, ttlMs };
}

function cookieOptions(app: FastifyInstance, maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: app.config.publicUrl.startsWith('https://'),
    path: `${API_PREFIX}/auth`,
    maxAge: maxAgeSeconds,
  };
}

export function clearRefreshCookie(app: FastifyInstance, reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, cookieOptions(app, 0));
}

/** Refresh token presented by the client: JSON body first, then (web clients only) the httpOnly cookie. */
export function presentedRefreshToken(request: FastifyRequest, bodyToken: string | undefined): string | null {
  if (bodyToken) return bodyToken;
  // The cookie is only honoured together with `X-Client: web`: a custom header cannot be sent cross-site
  // without a CORS preflight, which makes cookie-based refresh CSRF-proof on top of SameSite=Lax.
  if (request.headers['x-client'] !== 'web') return null;
  return request.cookies[REFRESH_COOKIE_NAME] || null;
}

/**
 * Builds the AuthTokens response. When a (new) refresh token is supplied it is returned in the body, or —
 * for web clients — set as the `vc_refresh` cookie and omitted from the body.
 */
export async function buildAuthTokens(
  app: FastifyInstance,
  reply: FastifyReply,
  ctx: ClientContext,
  input: {
    user: UserRow;
    sessionId: string;
    deviceId: string;
    profileId: string | null;
    refresh?: { token: string; ttlMs: number };
  },
): Promise<AuthTokens> {
  const accessToken = await app.services.tokens.signAccess({
    sub: input.user.id,
    role: input.user.role,
    sid: input.sessionId,
    did: input.deviceId,
    pid: input.profileId,
  });
  const body: AuthTokens = {
    accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    user: toMeUser(input.user),
    profileId: input.profileId,
  };
  if (input.refresh) {
    if (ctx.webMode) {
      reply.setCookie(REFRESH_COOKIE_NAME, input.refresh.token, cookieOptions(app, Math.floor(input.refresh.ttlMs / 1000)));
    } else {
      body.refreshToken = input.refresh.token;
    }
  }
  return body;
}

export interface RefreshedSession extends IssuedSession {
  user: UserRow;
}

/**
 * A just-rotated-away refresh token presented again within this window is a benign race, not theft: two browser
 * tabs sharing the `vc_refresh` cookie refreshing at the same moment (typical when a laptop wakes up), or an app
 * retrying after the response carrying the new token was lost. Such a replay is rotated again instead of killing
 * the session — but only when it comes from the client that did the rotation (see `sameClient`). A replay after the
 * window, or from another client within it, is treated as theft. Industry default (Okta/Auth0 "reuse interval").
 */
export const REFRESH_REUSE_GRACE_MS = 15_000;

/** A session with what refresh needs to know about its account and device. */
async function findSessionByHash(
  app: FastifyInstance,
  column: typeof sessions.refreshTokenHash | typeof sessions.previousTokenHash,
  hash: string,
) {
  const [row] = await app.db
    .select({ session: sessions, user: users, platform: devices.platform, deviceRevokedAt: devices.revokedAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(devices, eq(devices.id, sessions.deviceId))
    .where(eq(column, hash))
    .limit(1);
  return row ?? null;
}

type SessionLookup = NonNullable<Awaited<ReturnType<typeof findSessionByHash>>>;

const isDead = (row: SessionLookup, now: Date) =>
  !!row.session.revokedAt || !!row.deviceRevokedAt || row.session.expiresAt <= now;

/**
 * Validates and rotates a refresh token. Throws 401 for unknown / expired / revoked tokens and for replays of an
 * already-rotated token after the grace window (which also revokes the session it belonged to — the legitimate
 * client or an attacker holds a stale copy and we cannot tell which, so the session dies for both).
 */
export async function rotateRefreshToken(app: FastifyInstance, presented: string, ctx: ClientContext): Promise<RefreshedSession> {
  const hash = sha256(presented);
  const now = new Date();

  const current = await findSessionByHash(app, sessions.refreshTokenHash, hash);
  if (current) {
    if (isDead(current, now)) throw errors.unauthorized('Session expired');
    if (current.user.disabledAt) throw new AppError(403, ErrorCodes.accountDisabled, 'This account has been disabled');
    // Conditional on the presented hash so two concurrent refreshes cannot both rotate the same token.
    const rotated = await rotate(app, current, ctx, now, {
      match: eq(sessions.refreshTokenHash, hash),
      // The rotation time (lastUsedAt) anchors the grace window of the token being retired here.
      set: { previousTokenHash: hash, lastUsedAt: now },
    });
    if (rotated) return rotated;
    // Lost the race against a concurrent refresh of the same token: it is now that session's previous token.
  }

  const previous = await findSessionByHash(app, sessions.previousTokenHash, hash);
  if (!previous) throw errors.unauthorized('Invalid refresh token');
  if (isDead(previous, now)) throw errors.unauthorized('Session expired');
  if (previous.user.disabledAt) throw new AppError(403, ErrorCodes.accountDisabled, 'This account has been disabled');

  const graceStart = new Date(now.getTime() - REFRESH_REUSE_GRACE_MS);
  if (previous.session.lastUsedAt >= graceStart && sameClient(previous.session, ctx)) {
    // Re-rotate without moving lastUsedAt / previousTokenHash, so the window cannot be stretched by replaying
    // the old token over and over. The token issued by the first rotation is superseded by this one.
    const rotated = await rotate(app, previous, ctx, now, {
      match: and(eq(sessions.previousTokenHash, hash), gte(sessions.lastUsedAt, graceStart))!,
      set: {},
    });
    if (rotated) return rotated;
    throw errors.unauthorized('Invalid refresh token');
  }

  await revokeSessions(app, { userId: previous.session.userId, sessionId: previous.session.id }, 'refresh_token_reuse');
  await app.services.audit.record({
    actorUserId: previous.session.userId,
    action: 'session.token_reuse',
    targetType: 'session',
    targetId: previous.session.id,
    ip: ctx.ip,
  });
  throw errors.unauthorized('Invalid refresh token');
}

/**
 * True when a grace-window replay comes from the client that performed the rotation it races with (rotate()
 * stores that client's address and user agent on the session): two tabs of one browser, or an app retrying
 * after a lost response. A copy of the token replayed from anywhere else is treated as theft — re-rotating it
 * would hand the session to the replayer and silently strand the legitimate holder's newer token.
 */
function sameClient(session: SessionLookup['session'], ctx: ClientContext): boolean {
  if (session.ip !== null && session.ip !== ctx.ip) return false;
  if (session.userAgent !== null && ctx.userAgent !== null && session.userAgent !== ctx.userAgent) return false;
  return true;
}

/** Issues the next refresh token for a session (guarded by `match`) and slides its expiry. Null when the guard fails. */
async function rotate(
  app: FastifyInstance,
  row: SessionLookup,
  ctx: ClientContext,
  now: Date,
  opts: { match: SQL; set: Partial<typeof sessions.$inferInsert> },
): Promise<RefreshedSession | null> {
  const ttlMs = sessionTtlMs(row.platform);
  const next = randomToken();
  const [updated] = await app.db
    .update(sessions)
    .set({
      ...opts.set,
      refreshTokenHash: sha256(next),
      expiresAt: new Date(now.getTime() + ttlMs),
      ip: ctx.ip,
      ...(ctx.userAgent ? { userAgent: ctx.userAgent } : {}),
    })
    .where(and(eq(sessions.id, row.session.id), opts.match, isNull(sessions.revokedAt)))
    .returning({ id: sessions.id, profileId: sessions.profileId });
  if (!updated) return null;

  await app.db.update(devices).set({ lastSeenAt: now, lastIp: ctx.ip }).where(eq(devices.id, row.session.deviceId));
  return {
    user: row.user,
    sessionId: row.session.id,
    deviceId: row.session.deviceId,
    // Read back from the update: a profile switch may have landed since the lookup.
    profileId: updated.profileId,
    refreshToken: next,
    ttlMs,
  };
}

export interface RevokeFilter {
  userId: string;
  /** Only this session. */
  sessionId?: string;
  /** Only sessions of this device (the device itself is revoked even if it had no live session). */
  deviceId?: string;
  /** Every session except this one ("sign out everywhere else"). */
  exceptSessionId?: string;
}

/**
 * Revokes sessions matching the filter, marks devices without any remaining live session as revoked, drops
 * the auth plugin's session-validity cache (so outstanding access tokens stop working immediately) and stops
 * any streams playing on the revoked devices.
 */
export async function revokeSessions(
  app: FastifyInstance,
  filter: RevokeFilter,
  reason: string,
): Promise<{ sessionIds: string[]; deviceIds: string[] }> {
  const now = new Date();
  // Before the sessions: a TV redeeming its code meanwhile either sees the denial or created its session
  // before the update below (which then revokes it like every other session matching the filter).
  await denyPendingDeviceCodes(app, filter.userId);
  const conds: SQL[] = [eq(sessions.userId, filter.userId), isNull(sessions.revokedAt)];
  if (filter.sessionId) conds.push(eq(sessions.id, filter.sessionId));
  if (filter.deviceId) conds.push(eq(sessions.deviceId, filter.deviceId));
  if (filter.exceptSessionId) conds.push(ne(sessions.id, filter.exceptSessionId));

  const revoked = await app.db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(...conds))
    .returning({ id: sessions.id, deviceId: sessions.deviceId });
  const deviceIds = await settleRevokedSessions(app, filter.userId, revoked, reason, filter.deviceId ? [filter.deviceId] : []);
  return { sessionIds: revoked.map((s) => s.id), deviceIds };
}

/**
 * Follow-up once sessions are revoked (by revokeSessions, or inside another transaction — e.g. deleting a kids
 * profile — after it committed): drops their auth-cache entries so outstanding access tokens answer 401 at once,
 * marks devices left without a live session as revoked (`alsoDeviceIds`: devices to revoke even without a
 * session) and stops streams on those devices. Returns the revoked device ids.
 */
export async function settleRevokedSessions(
  app: FastifyInstance,
  userId: string,
  revoked: ReadonlyArray<{ id: string; deviceId: string }>,
  reason: string,
  alsoDeviceIds: readonly string[] = [],
): Promise<string[]> {
  const now = new Date();
  for (const s of revoked) app.invalidateSessionCache(s.id);
  await denyPendingDeviceCodes(app, userId);

  const candidateDevices = [...new Set([...revoked.map((s) => s.deviceId), ...alsoDeviceIds])];
  let deviceIds: string[] = [];
  if (candidateDevices.length) {
    const liveSession = app.db
      .select({ one: sql`1` })
      .from(sessions)
      .where(and(eq(sessions.deviceId, devices.id), isNull(sessions.revokedAt), sql`${sessions.expiresAt} > now()`));
    const rows = await app.db
      .update(devices)
      .set({ revokedAt: now })
      .where(
        and(
          eq(devices.userId, userId),
          inArray(devices.id, candidateDevices),
          isNull(devices.revokedAt),
          notExists(liveSession),
        ),
      )
      .returning({ id: devices.id });
    deviceIds = rows.map((r) => r.id);
  }

  if (deviceIds.length) await stopDeviceStreams(app, deviceIds, reason);
  return deviceIds;
}

/**
 * Denies the account's approved-but-not-yet-redeemed TV sign-in codes. Runs on every sign-out / revocation
 * (logout, device sign-out, sign out everywhere, password reset or change, refresh-token reuse): an approval
 * made earlier — possibly by a hijacked session, or by a victim tricked into approving an attacker's code — must
 * not outlive the clean-up and hand out a fresh session afterwards. A real TV redeems its code within seconds
 * of the approval, so this costs legitimate sign-ins nothing. The TV's next poll answers `forbidden`.
 */
export async function denyPendingDeviceCodes(app: FastifyInstance, userId: string): Promise<void> {
  await app.db
    .update(deviceCodes)
    .set({ deniedAt: new Date() })
    .where(and(eq(deviceCodes.approvedByUserId, userId), isNull(deviceCodes.consumedAt), isNull(deviceCodes.deniedAt)));
}

/** Stops active playback on signed-out devices. Best effort: sign-out must succeed even if this fails. */
async function stopDeviceStreams(app: FastifyInstance, deviceIds: string[], reason: string): Promise<void> {
  try {
    const active = await app.db
      .select({ id: playbackSessions.id })
      .from(playbackSessions)
      .where(and(inArray(playbackSessions.deviceId, deviceIds), isNull(playbackSessions.endedAt)));
    for (const p of active) await app.services.playback.stopSession(p.id, reason);
  } catch (err) {
    app.log.warn({ err, deviceIds }, 'failed to stop streams of signed-out devices');
  }
}
