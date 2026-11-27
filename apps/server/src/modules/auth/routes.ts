import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  AuthTokens,
  ErrorCodes,
  LoginRequest,
  LogoutRequest,
  Me,
  MeUser,
  OkResponse,
  RefreshRequest,
  RegisterRequest,
  SelectProfileRequest,
  UpdateAccountRequest,
} from '@viaucloudy/contracts';
import { passwordResetTokens, profiles, sessions, users } from '../../db/schema';
import { randomToken } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/passwords';
import { getSubscriptionSummary } from '../billing/summary';
import { createDefaultProfile, defaultProfileName, serializeProfile } from '../profiles/service';
import {
  buildAuthTokens,
  clearRefreshCookie,
  clientContext,
  createSession,
  presentedRefreshToken,
  revokeSessions,
  rotateRefreshToken,
  toMeUser,
} from './sessions';
import { FailureThrottle } from './throttle';
import {
  accountDisabled,
  invalidCredentials,
  isForeignKeyViolation,
  isUniqueViolation,
  summarizeEntitlements,
  wrongCurrentPassword,
} from './util';

/** Advisory-lock key serialising registrations, so exactly one account can become owner of a fresh server. */
const REGISTRATION_LOCK_KEY = 0x7663_7267; // "vcrg"

/** Wrong profile PINs: 5 per 15 minutes per profile, then 429. */
export const PIN_MAX_FAILURES = 5;
export const PIN_WINDOW_MS = 15 * 60_000;

const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const accountRoutes: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;
  const pinThrottle = new FailureThrottle(PIN_MAX_FAILURES, PIN_WINDOW_MS);
  // Verified against when the email is unknown so a miss costs the same argon2 time as a wrong password.
  // Computed eagerly at start-up: a lazily created hash would make the first unknown-email login measurably slower.
  const dummyHash = hashPassword(randomToken());
  dummyHash.catch(() => {}); // never unhandled at start-up; a (practically impossible) failure surfaces on login

  async function loadUser(userId: string) {
    const [user] = await app.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw errors.unauthorized();
    return user;
  }

  app.post(
    '/auth/register',
    {
      schema: { body: RegisterRequest, response: { 200: AuthTokens } },
      config: perMinute(limits.register),
    },
    async (request, reply) => {
      const { email, password, displayName, device } = request.body;
      const ctx = clientContext(request);

      // Cheap pre-check before spending argon2 time; re-checked authoritatively under the lock below.
      const [anyUser] = await app.db.select({ id: users.id }).from(users).limit(1);
      if (anyUser && !(await app.services.settings.get('registration.open'))) {
        throw errors.forbidden('Registration is closed on this server');
      }
      const [passwordHash, language] = await Promise.all([
        hashPassword(password),
        app.services.settings.get('metadata.language'),
      ]);

      let created;
      try {
        created = await app.db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK_KEY})`);
          const [existing] = await tx.select({ id: users.id }).from(users).limit(1);
          const isFirstUser = !existing;
          if (!isFirstUser && !(await app.services.settings.get('registration.open'))) {
            throw errors.forbidden('Registration is closed on this server');
          }
          const [dup] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
          if (dup) throw errors.conflict('An account with this email address already exists');

          const [user] = await tx
            .insert(users)
            .values({
              email,
              passwordHash,
              displayName: displayName ?? null,
              role: isFirstUser ? 'owner' : 'user',
              lastLoginAt: new Date(),
            })
            .returning();
          // The only profile of a brand-new account has no PIN, so it is selected right away.
          const profile = await createDefaultProfile(tx, user!.id, defaultProfileName(displayName, email), language);
          const session = await createSession(tx, { userId: user!.id, device, profileId: profile.id, ctx });
          return { user: user!, session };
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw errors.conflict('An account with this email address already exists');
        throw err;
      }

      const { user, session } = created;
      await app.services.audit.record({
        actorUserId: user.id,
        action: 'user.register',
        targetType: 'user',
        targetId: user.id,
        ip: ctx.ip,
        meta: { role: user.role, platform: device.platform },
      });
      return buildAuthTokens(app, reply, ctx, {
        user,
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        profileId: session.profileId,
        refresh: { token: session.refreshToken, ttlMs: session.ttlMs },
      });
    },
  );

  app.post(
    '/auth/login',
    {
      schema: { body: LoginRequest, response: { 200: AuthTokens } },
      config: perMinute(limits.login),
    },
    async (request, reply) => {
      const { email, password, device } = request.body;
      const ctx = clientContext(request);
      const [user] = await app.db.select().from(users).where(eq(users.email, email)).limit(1);
      if (!user) {
        await verifyPassword(await dummyHash, password);
        throw invalidCredentials();
      }
      if (!(await verifyPassword(user.passwordHash, password))) {
        await app.services.audit.record({
          actorUserId: user.id,
          action: 'user.login_failed',
          targetType: 'user',
          targetId: user.id,
          ip: ctx.ip,
        });
        throw invalidCredentials();
      }
      // Only revealed to someone who knows the password.
      if (user.disabledAt) throw accountDisabled();

      const now = new Date();
      const session = await app.db.transaction(async (tx) => {
        const s = await createSession(tx, { userId: user.id, device, profileId: null, ctx });
        await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
        return s;
      });
      await app.services.audit.record({
        actorUserId: user.id,
        action: 'user.login',
        targetType: 'device',
        targetId: session.deviceId,
        ip: ctx.ip,
        meta: { method: 'password', platform: device.platform },
      });
      return buildAuthTokens(app, reply, ctx, {
        user: { ...user, lastLoginAt: now },
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        profileId: null,
        refresh: { token: session.refreshToken, ttlMs: session.ttlMs },
      });
    },
  );

  app.post(
    '/auth/refresh',
    { schema: { body: RefreshRequest.nullish(), response: { 200: AuthTokens } } },
    async (request, reply) => {
      const ctx = clientContext(request);
      const token = presentedRefreshToken(request, request.body?.refreshToken);
      if (!token) throw errors.unauthorized('Refresh token required');
      let rotated;
      try {
        rotated = await rotateRefreshToken(app, token, ctx);
      } catch (err) {
        if (ctx.webMode) clearRefreshCookie(app, reply);
        throw err;
      }
      return buildAuthTokens(app, reply, ctx, {
        user: rotated.user,
        sessionId: rotated.sessionId,
        deviceId: rotated.deviceId,
        profileId: rotated.profileId,
        refresh: { token: rotated.refreshToken, ttlMs: rotated.ttlMs },
      });
    },
  );

  app.post(
    '/auth/logout',
    {
      schema: { body: LogoutRequest.nullish(), response: { 200: OkResponse } },
      onRequest: [app.authenticate],
    },
    async (request, reply) => {
      const auth = request.auth!;
      await revokeSessions(app, { userId: auth.userId, sessionId: auth.sessionId }, 'logout');
      app.invalidateSessionCache(auth.sessionId);
      clearRefreshCookie(app, reply);
      await app.services.audit.record({
        actorUserId: auth.userId,
        action: 'user.logout',
        targetType: 'device',
        targetId: auth.deviceId,
        ip: request.ip,
      });
      return { ok: true as const };
    },
  );

  app.get('/auth/me', { schema: { response: { 200: Me } }, onRequest: [app.authenticate] }, async (request) => {
    const auth = request.auth!;
    const [user, profileRows, subscription, entitlements] = await Promise.all([
      loadUser(auth.userId),
      auth.profileId
        ? app.db
            .select()
            .from(profiles)
            .where(and(eq(profiles.id, auth.profileId), eq(profiles.userId, auth.userId)))
            .limit(1)
        : Promise.resolve([]),
      getSubscriptionSummary(app.db, auth.userId),
      app.services.entitlements.getForUser(auth.userId),
    ]);
    const profile = profileRows[0];
    return {
      user: toMeUser(user),
      profile: profile ? serializeProfile(profile) : null,
      subscription,
      entitlements: summarizeEntitlements(entitlements),
      deviceId: auth.deviceId,
    };
  });

  app.post(
    '/auth/profile',
    {
      schema: { body: SelectProfileRequest, response: { 200: AuthTokens } },
      onRequest: [app.authenticate],
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { profileId, pin } = request.body;
      // Scoped to the caller's account: another account's profile id is simply "not found".
      const [profile] = await app.db
        .select()
        .from(profiles)
        .where(and(eq(profiles.id, profileId), eq(profiles.userId, auth.userId)))
        .limit(1);
      if (!profile) throw errors.notFound('Profile');

      if (profile.pinHash) {
        if (!pin) throw new AppError(403, ErrorCodes.profilePinRequired, 'This profile is locked with a PIN');
        // Checked and counted before the argon2 verification, so parallel guesses cannot slip past the limit.
        const wait = pinThrottle.begin(profile.id);
        if (wait > 0) {
          reply.header('retry-after', String(wait));
          throw errors.rateLimited('Too many incorrect PIN attempts. Try again later.');
        }
        const ok = /^\d{4}$/.test(pin) && (await verifyPassword(profile.pinHash, pin));
        if (!ok) {
          await app.services.audit.record({
            actorUserId: auth.userId,
            action: 'profile.pin_failed',
            targetType: 'profile',
            targetId: profile.id,
            ip: request.ip,
          });
          throw new AppError(403, ErrorCodes.invalidPin, 'Incorrect PIN');
        }
        pinThrottle.reset(profile.id);
      }

      const user = await loadUser(auth.userId);
      try {
        await app.db
          .update(sessions)
          .set({ profileId: profile.id })
          .where(and(eq(sessions.id, auth.sessionId), eq(sessions.userId, auth.userId)));
      } catch (err) {
        // The profile was deleted after the lookup above (another device): same answer as an unknown profile.
        if (isForeignKeyViolation(err)) throw errors.notFound('Profile');
        throw err;
      }
      return buildAuthTokens(app, reply, clientContext(request), {
        user,
        sessionId: auth.sessionId,
        deviceId: auth.deviceId,
        profileId: profile.id,
      });
    },
  );

  app.patch(
    '/auth/account',
    {
      schema: { body: UpdateAccountRequest, response: { 200: MeUser } },
      onRequest: [app.authenticate],
      config: perMinute(limits.login),
    },
    async (request) => {
      const auth = request.auth!;
      const { displayName, email, currentPassword } = request.body;
      const user = await loadUser(auth.userId);
      const patch: Partial<typeof users.$inferInsert> = {};
      if (displayName !== undefined && displayName !== user.displayName) patch.displayName = displayName;

      const emailChanged = email !== undefined && email !== user.email;
      if (emailChanged) {
        if (!currentPassword) throw errors.badRequest('currentPassword is required to change the email address');
        if (!(await verifyPassword(user.passwordHash, currentPassword))) throw wrongCurrentPassword();
        const [dup] = await app.db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, email), ne(users.id, user.id)))
          .limit(1);
        if (dup) throw errors.conflict('An account with this email address already exists');
        patch.email = email;
        patch.emailVerifiedAt = null;
      }
      if (Object.keys(patch).length === 0) return toMeUser(user);

      let updated;
      try {
        updated = await app.db.transaction(async (tx) => {
          const [row] = await tx.update(users).set(patch).where(eq(users.id, user.id)).returning();
          // Reset links already mailed to the old address must not outlive the change of address.
          if (emailChanged) await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id));
          return row!;
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw errors.conflict('An account with this email address already exists');
        throw err;
      }
      if (emailChanged) {
        // Tell the previous address, so the real owner notices a hijacked session changing the email.
        const serverName = await app.services.settings.get('server.name');
        app.services.mailer
          .send({
            to: user.email,
            subject: `Your ${serverName} email address was changed`,
            text:
              `The email address of your ${serverName} account was changed to ${updated.email}.\n\n` +
              `If you did not make this change, contact the server owner right away.`,
          })
          .catch((err: unknown) => request.log.warn({ err }, 'failed to send email-change notice'));
        // Receipts and the Billing Portal follow the new address. Never fails the request.
        await app.services.billing.syncCustomerEmail(user.id, updated.email);
        await app.services.audit.record({
          actorUserId: user.id,
          action: 'user.email_change',
          targetType: 'user',
          targetId: user.id,
          ip: request.ip,
          meta: { from: user.email, to: email },
        });
      }
      return toMeUser(updated);
    },
  );
};

export default accountRoutes;
