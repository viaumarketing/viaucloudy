import { and, eq, exists, gt, isNull, lt, or } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AuthTokens,
  DEVICE_CODE_INTERVAL_SECONDS,
  DEVICE_CODE_TTL_SECONDS,
  DeviceCodeApproveRequest,
  DeviceCodeInfo,
  DeviceCodeParams,
  DeviceCodePollRequest,
  DeviceCodeRequest,
  DeviceCodeResponse,
  ErrorCodes,
  OkResponse,
  Platform,
} from '@viaucloudy/contracts';
import { deviceCodes, sessions, users } from '../../db/schema';
import { humanCode, normalizeHumanCode, randomToken, sha256 } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { isRestrictedSession, restrictedProfileForbidden } from '../profiles/service';
import { buildAuthTokens, clientContext, createSession } from './sessions';
import { isUniqueViolation } from './util';

/**
 * TV sign-in, modelled on the OAuth 2.0 Device Authorization Grant (RFC 8628):
 *   1. TV:    POST /auth/device-code          → { deviceCode (secret), userCode "BCDF-GH23", verificationUrl }
 *   2. User:  opens /activate on a phone, signs in, GET /auth/device-code/{userCode}, then POST …/approve
 *   3. TV:    POST /auth/device-code/poll every `interval` seconds → 400 authorization_pending | slow_down |
 *             expired_token | forbidden, and finally AuthTokens — exactly once.
 */

/** Polls arriving this much earlier than `interval` are tolerated (network jitter, timer drift). */
const POLL_JITTER_MS = 1_000;
const CLEANUP_AFTER_MS = 24 * 60 * 60_000;

const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const expired = () => new AppError(400, ErrorCodes.deviceCodeExpired, 'This sign-in code has expired. Request a new one.');
const denied = () => new AppError(400, ErrorCodes.forbidden, 'Sign-in was denied');

const deviceCodeRoutes: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;

  /**
   * A code the signed-in user may still look at / act on (not expired, consumed, denied or taken). A restricted
   * (kids or teen) profile session may not sign in other devices: the new session would start without a profile
   * and so escape the restrictions and the PIN locks on the grown-ups' profiles.
   */
  async function findActionableCode(
    userCodeInput: string,
    auth: { userId: string; profileId: string | null; sessionId: string },
  ) {
    if (await isRestrictedSession(app.db, auth)) throw restrictedProfileForbidden('Signing in other devices');
    const userId = auth.userId;
    const userCode = normalizeHumanCode(userCodeInput);
    const [code] = await app.db
      .select()
      .from(deviceCodes)
      .where(
        and(
          eq(deviceCodes.userCode, userCode),
          gt(deviceCodes.expiresAt, new Date()),
          isNull(deviceCodes.consumedAt),
          isNull(deviceCodes.deniedAt),
          or(isNull(deviceCodes.approvedByUserId), eq(deviceCodes.approvedByUserId, userId)),
        ),
      )
      .limit(1);
    return code ?? null;
  }

  app.post(
    '/auth/device-code',
    {
      schema: { body: DeviceCodeRequest, response: { 200: DeviceCodeResponse } },
      config: perMinute(limits.deviceCode),
    },
    async (request) => {
      const { device } = request.body;
      const now = new Date();
      // Housekeeping: drop codes that expired more than a day ago (keeps the user-code space free).
      await app.db.delete(deviceCodes).where(lt(deviceCodes.expiresAt, new Date(now.getTime() - CLEANUP_AFTER_MS)));

      const deviceCode = randomToken();
      let userCode = '';
      for (let attempt = 0; ; attempt++) {
        userCode = humanCode();
        try {
          await app.db.insert(deviceCodes).values({
            userCode,
            deviceCodeHash: sha256(deviceCode),
            deviceName: device.name,
            platform: device.platform,
            appVersion: device.appVersion ?? null,
            expiresAt: new Date(now.getTime() + DEVICE_CODE_TTL_SECONDS * 1000),
          });
          break;
        } catch (err) {
          // 27^8 codes make collisions astronomically rare; retry a few times regardless.
          if (!isUniqueViolation(err) || attempt >= 4) throw err;
        }
      }

      const verificationUrl = `${app.config.publicUrl}/activate`;
      return {
        deviceCode,
        userCode,
        verificationUrl,
        verificationUrlComplete: `${verificationUrl}?code=${encodeURIComponent(userCode)}`,
        expiresIn: DEVICE_CODE_TTL_SECONDS,
        interval: DEVICE_CODE_INTERVAL_SECONDS,
      };
    },
  );

  app.post(
    '/auth/device-code/poll',
    { schema: { body: DeviceCodePollRequest, response: { 200: AuthTokens } } },
    async (request, reply) => {
      const ctx = clientContext(request);
      const now = new Date();
      const [code] = await app.db
        .select()
        .from(deviceCodes)
        .where(eq(deviceCodes.deviceCodeHash, sha256(request.body.deviceCode)))
        .limit(1);
      if (!code || code.consumedAt || code.expiresAt <= now) throw expired();
      if (code.deniedAt) throw denied();

      const tooSoon =
        code.lastPolledAt !== null &&
        now.getTime() - code.lastPolledAt.getTime() < DEVICE_CODE_INTERVAL_SECONDS * 1000 - POLL_JITTER_MS;
      await app.db.update(deviceCodes).set({ lastPolledAt: now }).where(eq(deviceCodes.id, code.id));
      if (tooSoon) throw new AppError(400, ErrorCodes.slowDown, `Poll at most every ${DEVICE_CODE_INTERVAL_SECONDS} seconds`);
      if (!code.approvedAt || !code.approvedByUserId) {
        throw new AppError(400, ErrorCodes.deviceCodePending, 'Waiting for the code to be approved');
      }

      const approvedBy = code.approvedByUserId;
      const result = await app.db.transaction(async (tx) => {
        // Exactly-once hand-out: only the poll that flips consumedAt receives tokens.
        // Re-checks the denial too: a sign-out of the approving account may have voided the approval since the read.
        const [claimed] = await tx
          .update(deviceCodes)
          .set({ consumedAt: now })
          .where(and(eq(deviceCodes.id, code.id), isNull(deviceCodes.consumedAt), isNull(deviceCodes.deniedAt)))
          .returning({ id: deviceCodes.id });
        if (!claimed) throw expired();
        const [user] = await tx.select().from(users).where(eq(users.id, approvedBy)).limit(1);
        if (!user || user.disabledAt) throw denied();
        const platform = Platform.safeParse(code.platform);
        const session = await createSession(tx, {
          userId: user.id,
          device: {
            name: code.deviceName,
            platform: platform.success ? platform.data : 'android_tv',
            appVersion: code.appVersion,
          },
          profileId: null,
          ctx,
        });
        await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
        return { user: { ...user, lastLoginAt: now }, session };
      });

      await app.services.audit.record({
        actorUserId: result.user.id,
        action: 'user.login',
        targetType: 'device',
        targetId: result.session.deviceId,
        ip: ctx.ip,
        meta: { method: 'device_code', platform: code.platform },
      });
      return buildAuthTokens(app, reply, ctx, {
        user: result.user,
        sessionId: result.session.sessionId,
        deviceId: result.session.deviceId,
        profileId: null,
        refresh: { token: result.session.refreshToken, ttlMs: result.session.ttlMs },
      });
    },
  );

  app.get(
    '/auth/device-code/:userCode',
    {
      schema: { params: DeviceCodeParams, response: { 200: DeviceCodeInfo } },
      onRequest: [app.authenticate],
      config: perMinute(limits.deviceCode * 3),
    },
    async (request) => {
      const code = await findActionableCode(request.params.userCode, request.auth!);
      if (!code) throw errors.notFound('Sign-in code');
      const platform = Platform.safeParse(code.platform);
      return {
        userCode: code.userCode,
        deviceName: code.deviceName,
        platform: platform.success ? platform.data : 'android_tv',
        expiresAt: code.expiresAt.toISOString(),
      };
    },
  );

  app.post(
    '/auth/device-code/approve',
    {
      schema: { body: DeviceCodeApproveRequest, response: { 200: OkResponse } },
      onRequest: [app.authenticate],
      config: perMinute(limits.deviceCode * 3),
    },
    async (request) => {
      const auth = request.auth!;
      const code = await findActionableCode(request.body.userCode, auth);
      if (!code) throw errors.notFound('Sign-in code');
      const now = new Date();
      const stillOpen = and(
        eq(deviceCodes.id, code.id),
        gt(deviceCodes.expiresAt, now),
        isNull(deviceCodes.consumedAt),
        isNull(deviceCodes.deniedAt),
        or(isNull(deviceCodes.approvedByUserId), eq(deviceCodes.approvedByUserId, auth.userId)),
      );
      // The approving session must still be live when the approval is written: a sign-out racing this request
      // either commits first (no approval) or denies the approval right after (denyPendingDeviceCodes).
      const sessionLive = exists(
        app.db
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.id, auth.sessionId), eq(sessions.userId, auth.userId), isNull(sessions.revokedAt))),
      );
      const [updated] = await app.db
        .update(deviceCodes)
        .set(request.body.approve ? { approvedByUserId: auth.userId, approvedAt: now } : { deniedAt: now })
        .where(request.body.approve ? and(stillOpen, sessionLive) : stillOpen)
        .returning({ id: deviceCodes.id });
      if (!updated) throw errors.notFound('Sign-in code');

      await app.services.audit.record({
        actorUserId: auth.userId,
        action: request.body.approve ? 'device_code.approve' : 'device_code.deny',
        targetType: 'device_code',
        targetId: code.id,
        ip: request.ip,
        meta: { deviceName: code.deviceName, platform: code.platform },
      });
      return { ok: true as const };
    },
  );
};

export default deviceCodeRoutes;
