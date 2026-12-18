import { and, desc, eq, gt, ne, sql } from 'drizzle-orm';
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
} from '@vyntrix/contracts';
import { auditLog, passwordResetTokens, profiles, sessions, users } from '../../db/schema';
import { randomToken } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/passwords';
import { getSubscriptionSummary } from '../access/summary';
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
import { authThrottles, checkAccountPassword, clientAddressKey, throwIfThrottled } from './throttle';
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

export { PIN_MAX_FAILURES, PIN_WINDOW_MS } from './throttle';

/**
 * Wrong profile PINs per profile and 24 hours, counted in the audit log so the cap survives restarts: without it
 * the 15-minute in-memory window still allows ~480 guesses a day, enough to find a 4-digit PIN in about 10 days.
 * Setting or removing the profile's PIN (account password required) starts the count afresh.
 */
export const PIN_DAILY_MAX_FAILURES = 20;
export const PIN_DAILY_WINDOW_MS = 24 * 60 * 60_000;

const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const registrationClosed = () =>
  errors.forbidden('Sign-ups are closed on this server. Ask the server owner for an invite link.');

const accountRoutes: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;
  const throttles = authThrottles(app);
  // Verified against when the email is unknown so a miss costs the same argon2 time as a wrong password.
  // Computed eagerly at start-up: a lazily created hash would make the first unknown-email login measurably slower.
  const dummyHash = hashPassword(randomToken());
  dummyHash.catch(() => {}); // never unhandled at start-up; a (practically impossible) failure surfaces on login

  async function loadUser(userId: string) {
    const [user] = await app.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw errors.unauthorized();
    return user;
  }

  /** Seconds until the profile's daily wrong-PIN cap frees up again, or 0 when it is not reached. */
  async function pinDailyCapWait(profileId: string): Promise<number> {
    const now = Date.now();
    const rows = await app.db
      .select({ at: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, 'profile.pin_failed'),
          eq(auditLog.targetId, profileId),
          gt(auditLog.createdAt, new Date(now - PIN_DAILY_WINDOW_MS)),
          sql`${auditLog.createdAt} > coalesce((select max(a.created_at) from audit_log a where a.target_id = ${profileId} and a.action in ('profile.pin_set', 'profile.pin_removed')), '-infinity'::timestamptz)`,
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(PIN_DAILY_MAX_FAILURES);
    if (rows.length < PIN_DAILY_MAX_FAILURES) return 0;
    const oldestCounted = rows[rows.length - 1]!.at.getTime();
    return Math.max(1, Math.ceil((oldestCounted + PIN_DAILY_WINDOW_MS - now) / 1000));
  }

  app.post(
    '/auth/register',
    {
      schema: { body: RegisterRequest, response: { 200: AuthTokens } },
      config: perMinute(limits.register),
    },
    async (request, reply) => {
      const { email, password, displayName, device, inviteCode } = request.body;
      const ctx = clientContext(request);

      // Cheap pre-checks before spending argon2 time; re-checked authoritatively under the lock below.
      const [anyUser] = await app.db.select({ id: users.id }).from(users).limit(1);
      if (inviteCode) {
        await app.services.access.checkInvite(inviteCode);
      } else if (anyUser && !(await app.services.settings.get('registration.open'))) {
        throw registrationClosed();
      }
      // "Already registered" (409) tells whether an address has an account. The sign-up form needs that answer
      // ("sign in instead"), so it is not hidden, but a client address gets only a few of them per hour: after
      // that every sign-up from it answers 429 (also for new addresses, or 200 vs 429 would be the oracle).
      const addressKey = clientAddressKey(request.ip);
      throwIfThrottled(
        reply,
        throttles.registerConflict.retryAfterSeconds(addressKey),
        'Too many sign-up attempts for existing accounts. Try again later or sign in.',
      );
      const conflict = () => {
        throttles.registerConflict.fail(addressKey);
        return errors.conflict('An account with this email address already exists');
      };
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
          if (!isFirstUser && !inviteCode && !(await app.services.settings.get('registration.open'))) {
            throw registrationClosed();
          }
          const [dup] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
          if (dup) throw conflict();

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
          // The owner has full access; everyone else gets the invite's level or the default level, if any.
          const access = isFirstUser ? null : await app.services.access.grantOnSignup(tx, user!.id, { inviteCode });
          // The only profile of a brand-new account has no PIN, so it is selected right away.
          const profile = await createDefaultProfile(tx, user!.id, defaultProfileName(displayName, email), language);
          const session = await createSession(tx, { userId: user!.id, device, profileId: profile.id, ctx });
          return { user: user!, session, access };
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict();
        throw err;
      }

      const { user, session, access } = created;
      await app.services.audit.record({
        actorUserId: user.id,
        action: 'user.register',
        targetType: 'user',
        targetId: user.id,
        ip: ctx.ip,
        meta: { role: user.role, platform: device.platform, planId: access?.planId ?? null, inviteId: access?.inviteId ?? null },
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
      // Per account, on top of the per-address limit: a botnet (or an IPv6 range) gets no more guesses than one
      // client. Keyed by the address as typed, known or not, so the answer reveals nothing. Counted up front so
      // parallel guesses cannot slip past it; a correct password clears it. Sessions already signed in keep working.
      throwIfThrottled(reply, throttles.login.begin(email), 'Too many failed sign-in attempts. Try again later.');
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
      throttles.login.reset(email);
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
        throwIfThrottled(
          reply,
          await pinDailyCapWait(profile.id),
          'Too many incorrect PIN attempts today. Try again later, or reset the PIN with the account password.',
        );
        // Checked and counted before the argon2 verification, so parallel guesses cannot slip past the limit.
        throwIfThrottled(reply, throttles.pin.begin(profile.id), 'Too many incorrect PIN attempts. Try again later.');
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
        throttles.pin.reset(profile.id);
      }

      const user = await loadUser(auth.userId);
      try {
        await app.db.transaction(async (tx) => {
          // Share-locks the profile until the selection is stored, so a PIN set meanwhile (which clears the
          // selection on other sessions, see PUT /profiles/{id}/pin) cannot slip in between the check and the write.
          const [current] = await tx
            .select({ pinHash: profiles.pinHash })
            .from(profiles)
            .where(and(eq(profiles.id, profile.id), eq(profiles.userId, auth.userId)))
            .for('share');
          if (!current) throw errors.notFound('Profile');
          if (current.pinHash && current.pinHash !== profile.pinHash) {
            throw new AppError(403, ErrorCodes.profilePinRequired, 'This profile is locked with a PIN');
          }
          await tx
            .update(sessions)
            .set({ profileId: profile.id })
            .where(and(eq(sessions.id, auth.sessionId), eq(sessions.userId, auth.userId)));
        });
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
    async (request, reply) => {
      const auth = request.auth!;
      const { displayName, email, currentPassword } = request.body;
      const user = await loadUser(auth.userId);
      const patch: Partial<typeof users.$inferInsert> = {};
      if (displayName !== undefined && displayName !== user.displayName) patch.displayName = displayName;

      const emailChanged = email !== undefined && email !== user.email;
      if (emailChanged) {
        if (!currentPassword) throw errors.badRequest('currentPassword is required to change the email address');
        // Like sign-up, "address taken" (409) answers are limited per account, so an account cannot be used to
        // probe which addresses are registered.
        throwIfThrottled(
          reply,
          throttles.emailChangeConflict.retryAfterSeconds(user.id),
          'Too many attempts with addresses that are already in use. Try again later.',
        );
        if (!(await checkAccountPassword(app, reply, user.id, () => verifyPassword(user.passwordHash, currentPassword)))) {
          throw wrongCurrentPassword();
        }
        const [dup] = await app.db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, email), ne(users.id, user.id)))
          .limit(1);
        if (dup) {
          throttles.emailChangeConflict.fail(user.id);
          throw errors.conflict('An account with this email address already exists');
        }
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
        if (isUniqueViolation(err)) {
          throttles.emailChangeConflict.fail(user.id);
          throw errors.conflict('An account with this email address already exists');
        }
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
