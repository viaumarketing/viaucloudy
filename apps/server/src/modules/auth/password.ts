import { and, eq, gt, isNull } from 'drizzle-orm';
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
import { wrongCurrentPassword } from './util';

export const PASSWORD_RESET_TTL_MS = 60 * 60_000;

const perMinute = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const invalidResetToken = () =>
  new AppError(400, ErrorCodes.invalidToken, 'This password reset link is invalid or has expired');

const passwordRoutes: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;

  app.post(
    '/auth/password/forgot',
    {
      schema: { body: ForgotPasswordRequest, response: { 200: OkResponse } },
      config: perMinute(limits.passwordForgot),
    },
    async (request) => {
      const { email } = request.body;
      const [user] = await app.db
        .select({ id: users.id, email: users.email, disabledAt: users.disabledAt })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (user && !user.disabledAt) {
        const token = randomToken();
        const now = new Date();
        await app.db.transaction(async (tx) => {
          // Only the most recent link works. Older rows (pending, used or expired) are dropped rather than
          // flagged, so the table holds at most one row per account instead of growing with every request.
          await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id));
          await tx.insert(passwordResetTokens).values({
            userId: user.id,
            tokenHash: sha256(token),
            expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
          });
        });

        const serverName = await app.services.settings.get('server.name');
        const link = `${app.config.publicUrl}/reset-password?token=${encodeURIComponent(token)}`;
        // Not awaited: a slow SMTP round-trip would otherwise reveal whether the address has an account.
        app.services.mailer
          .send({
            to: user.email,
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
          .catch((err: unknown) => request.log.warn({ err }, 'failed to send password reset email'));

        await app.services.audit.record({
          actorUserId: user.id,
          action: 'user.password_reset_requested',
          targetType: 'user',
          targetId: user.id,
          ip: request.ip,
        });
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
    async (request) => {
      const auth = request.auth!;
      const { currentPassword, newPassword } = request.body;
      const [user] = await app.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
      if (!user) throw errors.unauthorized();
      if (!(await verifyPassword(user.passwordHash, currentPassword))) throw wrongCurrentPassword();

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
