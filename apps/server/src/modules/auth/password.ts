import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  ChangePasswordRequest,
  ErrorCodes,
  ForgotPasswordRequest,
  OkResponse,
  ResetPasswordRequest,
} from '@viaucloudy/contracts';
import { passwordResetTokens, users } from '../../db/schema';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, errors } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/passwords';
import { revokeSessions } from './sessions';
import { authThrottles, checkAccountPassword } from './throttle';
import { wrongCurrentPassword } from './util';

export const PASSWORD_RESET_TTL_MS = 60 * 60_000;
/** A link younger than this is not replaced by a new request (no new mail either). */
export const PASSWORD_RESET_RESEND_COOLDOWN_MS = 5 * 60_000;

const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const invalidResetToken = () =>
  new AppError(400, ErrorCodes.invalidToken, 'This password reset link is invalid or has expired');

/** Detached reset-mail work still running, per app (see POST /auth/password/forgot). */
const pendingWork = new WeakMap<object, Set<Promise<void>>>();

function pendingResetWork(app: { services: object }): Set<Promise<void>> {
  let set = pendingWork.get(app.services);
  if (!set) {
    set = new Set();
    pendingWork.set(app.services, set);
  }
  return set;
}

/** Resolves once every reset request accepted so far has finished its detached work (app close, tests). */
export async function settlePasswordResetWork(app: { services: object }): Promise<void> {
  const set = pendingResetWork(app);
  while (set.size) await Promise.allSettled([...set]);
}

const passwordRoutes: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;

  const throttles = authThrottles(app);
  const pending = pendingResetWork(app);
  app.addHook('onClose', () => settlePasswordResetWork(app));

  /**
   * Issues a reset link for an existing, enabled account and mails it — unless one was mailed moments ago or
   * the hourly cap is reached. Then nothing happens: a stranger repeating the request can neither flood the
   * inbox nor void the link the owner already has (each new link replaces the previous one).
   */
  async function issueResetLink(userId: string, ip: string, log: FastifyBaseLogger): Promise<void> {
    const now = new Date();
    const token = randomToken();
    const issued = await app.db.transaction(async (tx) => {
      // Serialises concurrent requests for one account (the check below must see the other's row).
      const [user] = await tx
        .select({ id: users.id, email: users.email, disabledAt: users.disabledAt })
        .from(users)
        .where(eq(users.id, userId))
        .for('no key update');
      if (!user || user.disabledAt) return null;
      const [recent] = await tx
        .select({ id: passwordResetTokens.id })
        .from(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.userId, userId),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now),
            gt(passwordResetTokens.createdAt, new Date(now.getTime() - PASSWORD_RESET_RESEND_COOLDOWN_MS)),
          ),
        )
        .limit(1);
      if (recent) return null;
      if (throttles.resetMail.begin(userId) > 0) return null;
      // Only the most recent link works. Older rows (pending, used or expired) are dropped rather than
      // flagged, so the table holds at most one row per account instead of growing with every request.
      await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
      await tx.insert(passwordResetTokens).values({
        userId,
        tokenHash: sha256(token),
        expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
      });
      return user;
    });
    if (!issued) return;

    const serverName = await app.services.settings.get('server.name');
    const link = `${app.config.publicUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await app.services.mailer
      .send({
        to: issued.email,
        subject: `Reset your ${serverName} password`,
        text:
          `Someone (hopefully you) asked to reset the password for your ${serverName} account.\n\n` +
          `Choose a new password here (the link is valid for 1 hour and works once):\n${link}\n\n` +
          `If you did not ask for this, you can ignore this email — your password stays the same.`,
        html:
          `<p>Someone (hopefully you) asked to reset the password for your ${escapeHtml(serverName)} account.</p>` +
          `<p><a href="${escapeHtml(link)}">Choose a new password</a> (valid for 1 hour, works once).</p>` +
          `<p>If you did not ask for this, you can ignore this email — your password stays the same.</p>`,
      })
      .catch((err: unknown) => log.warn({ err }, 'failed to send password reset email'));

    await app.services.audit.record({
      actorUserId: issued.id,
      action: 'user.password_reset_requested',
      targetType: 'user',
      targetId: issued.id,
      ip,
    });
  }

  app.post(
    '/auth/password/forgot',
    {
      schema: { body: ForgotPasswordRequest, response: { 200: OkResponse } },
      config: perMinute(limits.passwordForgot),
    },
    async (request) => {
      const { email } = request.body;
      const [user] = await app.db
        .select({ id: users.id, disabledAt: users.disabledAt })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      // Everything after the lookup runs detached: the answer takes the same time whether or not the address
      // has an account (awaiting the token transaction, the mail and the audit row would reveal it).
      if (user && !user.disabledAt) {
        const work = issueResetLink(user.id, request.ip, request.log).catch((err: unknown) =>
          request.log.warn({ err }, 'password reset request failed'),
        );
        pending.add(work);
        void work.finally(() => pending.delete(work));
      }
      return { ok: true as const };
    },
  );

  app.post(
    '/auth/password/reset',
    {
      schema: { body: ResetPasswordRequest, response: { 200: OkResponse } },
      config: perMinute(limits.passwordForgot),
    },
    async (request) => {
      const { token, password } = request.body;
      const tokenHash = sha256(token);
      const now = new Date();
      const valid = and(
        eq(passwordResetTokens.tokenHash, tokenHash),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, now),
      );
      // Check before hashing so junk tokens cannot make the server burn argon2 time.
      const [pending] = await app.db.select({ id: passwordResetTokens.id }).from(passwordResetTokens).where(valid).limit(1);
      if (!pending) throw invalidResetToken();

      const passwordHash = await hashPassword(password);
      const userId = await app.db.transaction(async (tx) => {
        // Single use: whoever marks the token used first wins.
        const [row] = await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.id, pending.id), valid))
          .returning({ userId: passwordResetTokens.userId });
        if (!row) throw invalidResetToken();
        await tx.update(users).set({ passwordHash }).where(eq(users.id, row.userId));
        return row.userId;
      });

      await revokeSessions(app, { userId }, 'password_reset');
      await app.services.audit.record({
        actorUserId: userId,
        action: 'user.password_reset',
        targetType: 'user',
        targetId: userId,
        ip: request.ip,
      });
      return { ok: true as const };
    },
  );

  app.post(
    '/auth/password/change',
    {
      schema: { body: ChangePasswordRequest, response: { 200: OkResponse } },
      onRequest: [app.authenticate],
      config: perMinute(limits.login),
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { currentPassword, newPassword } = request.body;
      const [user] = await app.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
      if (!user) throw errors.unauthorized();
      if (!(await checkAccountPassword(app, reply, user.id, () => verifyPassword(user.passwordHash, currentPassword)))) {
        throw wrongCurrentPassword();
      }

      const passwordHash = await hashPassword(newPassword);
      const now = new Date();
      await app.db.transaction(async (tx) => {
        await tx.update(users).set({ passwordHash }).where(eq(users.id, user.id));
        // Outstanding reset links were issued for the old password.
        await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
      });
      const { sessionIds } = await revokeSessions(app, { userId: user.id, exceptSessionId: auth.sessionId }, 'password_change');
      await app.services.audit.record({
        actorUserId: user.id,
        action: 'user.password_change',
        targetType: 'user',
        targetId: user.id,
        ip: request.ip,
        meta: { revokedSessions: sessionIds.length },
      });
      return { ok: true as const };
    },
  );
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export default passwordRoutes;
