import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AvatarKey,
  AvatarList,
  CreateProfileRequest,
  ErrorCodes,
  OkResponse,
  Profile,
  ProfileList,
  ProfileParams,
  SetProfilePinRequest,
  UpdateProfileRequest,
} from '@viaucloudy/contracts';
import type { DbOrTx } from '../../db/client';
import { playbackSessions, profiles, sessions, users } from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/passwords';
import { settleRevokedSessions } from '../auth/sessions';
import { authThrottles, checkAccountPassword } from '../auth/throttle';
import { wrongCurrentPassword } from '../auth/util';
import { AVATARS, getRenderedAvatar, isAvatarKey, pickAvatar } from './avatars';
import {
  avatarUrl,
  effectiveMaturity,
  isRestrictedProfile,
  isRestrictedSession,
  listProfiles,
  restrictedProfileForbidden,
  serializeProfile,
} from './service';

/** Avatar images are immutable per key in practice; cache them for a month and revalidate via ETag. */
const AVATAR_CACHE_CONTROL = 'public, max-age=2592000, stale-while-revalidate=86400';

/**
 * `profiles` module — "Who's watching?" profiles of an account, PIN locks, and the built-in avatar set.
 * Every lookup is scoped to the caller's account (another account's profile id answers 404).
 */
const profilesModule: FastifyPluginAsyncZod = async (app) => {
  const limits = app.config.authRateLimits;

  /**
   * Locks the account row: serialises profile creation / renaming / deletion so the plan limit, unique names and
   * "keep the last profile" hold under concurrency. `FOR NO KEY UPDATE` (not `FOR UPDATE`) so it does not block
   * the FK key-share locks that unrelated inserts referencing the user (audit log, playback, …) take meanwhile.
   */
  const lockAccount = (tx: DbOrTx, userId: string) =>
    tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');

  async function findOwnedProfile(db: DbOrTx, id: string, userId: string) {
    const [row] = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, id), eq(profiles.userId, userId)))
      .limit(1);
    if (!row) throw errors.notFound('Profile');
    return row;
  }

  /**
   * Revokes the account's live sessions that have `profileId` selected (inside the deleting / locking
   * transaction), except `exceptSessionId`. The profile row is locked first: a concurrent "select this profile"
   * holds an FK key-share lock on it until it commits, so the lock waits for that switch and the revoke below sees
   * it. Without it, a switch committing between the revoke and the delete would survive as an unrevoked,
   * profile-less session. Take it only after the streams were stopped — stopping one writes rows referencing the
   * profile from another connection. Follow up with `settleRevokedSessions` once the transaction committed.
   */
  async function revokeSessionsOnProfile(tx: DbOrTx, userId: string, profileId: string, exceptSessionId?: string) {
    await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).for('update');
    return tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          eq(sessions.profileId, profileId),
          isNull(sessions.revokedAt),
          exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
        ),
      )
      .returning({ id: sessions.id, deviceId: sessions.deviceId });
  }

  /** Best effort: deleting a profile must not fail because a stream could not be stopped. */
  async function stopProfileStreams(db: DbOrTx, profileId: string): Promise<void> {
    try {
      const active = await db
        .select({ id: playbackSessions.id })
        .from(playbackSessions)
        .where(and(eq(playbackSessions.profileId, profileId), isNull(playbackSessions.endedAt)));
      for (const p of active) await app.services.playback.stopSession(p.id, 'profile_deleted');
    } catch (err) {
      app.log.warn({ err, profileId }, 'failed to stop streams of a deleted profile');
    }
  }

  function assertAvatar(key: string | undefined): void {
    if (key !== undefined && !isAvatarKey(key)) throw errors.badRequest(`Unknown avatar "${key}"`);
  }

  app.get('/profiles', { schema: { response: { 200: ProfileList } }, onRequest: [app.authenticate] }, async (request) => {
    const rows = await listProfiles(app.db, request.auth!.userId);
    return rows.map(serializeProfile);
  });

  app.post(
    '/profiles',
    { schema: { body: CreateProfileRequest, response: { 200: Profile } }, onRequest: [app.authenticate] },
    async (request) => {
      const auth = request.auth!;
      const body = request.body;
      assertAvatar(body.avatar);
      const [restricted, entitlements, defaultLanguage] = await Promise.all([
        isRestrictedSession(app.db, auth),
        app.services.entitlements.getForUser(auth.userId),
        app.services.settings.get('metadata.language'),
      ]);
      if (restricted) throw restrictedProfileForbidden('Adding profiles');
      const isKids = body.isKids ?? false;

      const row = await app.db.transaction(async (tx) => {
        await lockAccount(tx, auth.userId);
        const existing = await tx
          .select({ name: profiles.name, avatar: profiles.avatar, sortOrder: profiles.sortOrder })
          .from(profiles)
          .where(eq(profiles.userId, auth.userId));
        if (existing.length >= entitlements.maxProfiles) {
          throw new AppError(
            403,
            ErrorCodes.profileLimitReached,
            `Your plan allows up to ${entitlements.maxProfiles} profile${entitlements.maxProfiles === 1 ? '' : 's'}`,
            { maxProfiles: entitlements.maxProfiles },
          );
        }
        if (existing.some((p) => p.name.toLowerCase() === body.name.toLowerCase())) {
          throw errors.conflict('A profile with this name already exists');
        }
        const [created] = await tx
          .insert(profiles)
          .values({
            userId: auth.userId,
            name: body.name,
            avatar: body.avatar ?? pickAvatar(existing.map((p) => p.avatar), isKids),
            isKids,
            maturityLevel: effectiveMaturity(isKids, body.maturityLevel),
            language: body.language ?? defaultLanguage,
            sortOrder: existing.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1,
          })
          .returning();
        return created!;
      });
      return serializeProfile(row);
    },
  );

  app.patch(
    '/profiles/:id',
    {
      schema: { params: ProfileParams, body: UpdateProfileRequest, response: { 200: Profile } },
      onRequest: [app.authenticate],
    },
    async (request) => {
      const auth = request.auth!;
      const body = request.body;
      assertAvatar(body.avatar);
      const restricted = await isRestrictedSession(app.db, auth);

      const updated = await app.db.transaction(async (tx) => {
        await lockAccount(tx, auth.userId);
        const profile = await findOwnedProfile(tx, request.params.id, auth.userId);
        if (restricted) {
          // A restricted session may only personalise itself, and never loosen its own restrictions (turning a
          // profile into a kids profile, or lowering its level, is fine).
          if (profile.id !== auth.profileId) throw restrictedProfileForbidden('Editing other profiles');
          if (
            (body.isKids === false && profile.isKids) ||
            (body.maturityLevel !== undefined && body.maturityLevel > profile.maturityLevel)
          ) {
            throw restrictedProfileForbidden('Changing parental controls');
          }
        }

        if (body.name !== undefined && body.name.toLowerCase() !== profile.name.toLowerCase()) {
          const [clash] = await tx
            .select({ id: profiles.id })
            .from(profiles)
            .where(and(eq(profiles.userId, auth.userId), sql`lower(${profiles.name}) = ${body.name.toLowerCase()}`))
            .limit(1);
          if (clash) throw errors.conflict('A profile with this name already exists');
        }

        const isKids = body.isKids ?? profile.isKids;
        const patch: Partial<typeof profiles.$inferInsert> = {
          ...(body.name !== undefined && { name: body.name }),
          ...(body.avatar !== undefined && { avatar: body.avatar }),
          ...(body.language !== undefined && { language: body.language }),
          ...(body.subtitleLanguage !== undefined && { subtitleLanguage: body.subtitleLanguage }),
          ...(body.audioLanguage !== undefined && { audioLanguage: body.audioLanguage }),
          ...(body.autoplayNextEpisode !== undefined && { autoplayNextEpisode: body.autoplayNextEpisode }),
          ...(body.autoplayPreviews !== undefined && { autoplayPreviews: body.autoplayPreviews }),
          isKids,
          // Turning a profile into a kids profile caps its current level at 7 as well.
          maturityLevel: effectiveMaturity(isKids, body.maturityLevel, profile.maturityLevel),
        };
        const [row] = await tx
          .update(profiles)
          .set(patch)
          .where(and(eq(profiles.id, profile.id), eq(profiles.userId, auth.userId)))
          .returning();
        return row!;
      });
      return serializeProfile(updated);
    },
  );

  app.put(
    '/profiles/:id/pin',
    {
      schema: { params: ProfileParams, body: SetProfilePinRequest, response: { 200: OkResponse } },
      onRequest: [app.authenticate],
      config: { rateLimit: { max: limits.login, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const auth = request.auth!;
      const { pin, password } = request.body;
      const profile = await findOwnedProfile(app.db, request.params.id, auth.userId);
      const [user] = await app.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, auth.userId)).limit(1);
      if (!user) throw errors.unauthorized();
      // Setting or removing a lock always needs the account password, so a kid cannot unlock a parent profile.
      if (!(await checkAccountPassword(app, reply, auth.userId, () => verifyPassword(user.passwordHash, password)))) {
        throw wrongCurrentPassword();
      }

      const pinHash = pin === null ? null : await hashPassword(pin);
      const { unselected, signedOut } = await app.db.transaction(async (tx) => {
        // The row as it is now (locked until commit): kids mode or the level may have changed since the lookup.
        const [current] = await tx
          .update(profiles)
          .set({ pinHash })
          .where(and(eq(profiles.id, profile.id), eq(profiles.userId, auth.userId)))
          .returning({ isKids: profiles.isKids, maturityLevel: profiles.maturityLevel });
        if (!current) throw errors.notFound('Profile');
        if (pin === null) return { unselected: [], signedOut: [] };
        // A new or changed lock applies to devices that already have the profile selected too. This session keeps
        // its selection: it just proved the account password.
        if (isRestrictedProfile(current)) {
          // A kids or teen profile: a device without a profile counts as a grown-up's fresh sign-in (admin rights
          // on a staff account, adding 18+ profiles, approving TV codes), so dropping the selection would hand a
          // child's device the run of the account on its next refresh. Sign those devices out instead, as
          // deleting the profile does.
          return { unselected: [], signedOut: await revokeSessionsOnProfile(tx, auth.userId, profile.id, auth.sessionId) };
        }
        // An 18+ profile: those devices go back to "Who's watching?" (their next refresh carries no profile) and
        // must enter the PIN. Their outstanding access tokens stop working on profile routes at once
        // (requireProfile checks the session's selection for PIN-locked profiles), and on account / admin routes
        // (isRestrictedSession). Without a profile they keep the account's grown-up rights, staff rights included:
        // the PIN locks the profile, not the device (SECURITY.md, "Staff accounts"); signing out does that.
        const cleared = await tx
          .update(sessions)
          .set({ profileId: null })
          .where(
            and(
              eq(sessions.userId, auth.userId),
              eq(sessions.profileId, profile.id),
              ne(sessions.id, auth.sessionId),
              isNull(sessions.revokedAt),
            ),
          )
          .returning({ id: sessions.id });
        return { unselected: cleared, signedOut: [] };
      });
      for (const s of unselected) app.invalidateSessionCache(s.id);
      // Drops their cached validity (outstanding access tokens answer 401 at once) and stops their streams.
      if (signedOut.length) await settleRevokedSessions(app, auth.userId, signedOut, 'profile_pin_set');
      // The account holder (re)set the lock: earlier wrong guesses no longer count against it.
      authThrottles(app).pin.reset(profile.id);
      await app.services.audit.record({
        actorUserId: auth.userId,
        action: pin === null ? 'profile.pin_removed' : 'profile.pin_set',
        targetType: 'profile',
        targetId: profile.id,
        ip: request.ip,
        ...(unselected.length ? { meta: { unselectedSessions: unselected.length } } : {}),
        ...(signedOut.length ? { meta: { revokedSessions: signedOut.length } } : {}),
      });
      return { ok: true as const };
    },
  );

  app.delete(
    '/profiles/:id',
    { schema: { params: ProfileParams, response: { 200: OkResponse } }, onRequest: [app.authenticate] },
    async (request) => {
      const auth = request.auth!;
      if (await isRestrictedSession(app.db, auth)) throw restrictedProfileForbidden('Deleting profiles');
      const { isKids, restricted, signedOut } = await app.db.transaction(async (tx) => {
        await lockAccount(tx, auth.userId);
        const profile = await findOwnedProfile(tx, request.params.id, auth.userId);
        const [{ count } = { count: 0 }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(profiles)
          .where(eq(profiles.userId, auth.userId));
        if (count <= 1) throw errors.conflict('An account needs at least one profile');
        // Its playback rows are about to cascade away: end the streams first so no transcoder is orphaned.
        await stopProfileStreams(tx, profile.id);
        // Sessions that had it selected fall back to "no profile" (FK set null), with the account's grown-up rights
        // (their tokens naming the deleted profile are refused until refreshed) — fine for an adult profile, but
        // a device handed to a child would then refresh into the profile picker, outside the kids / teen limits.
        // Sign those devices out instead (before the delete: afterwards the selection is gone).
        const restrictedProfile = isRestrictedProfile(profile);
        const signedOut = restrictedProfile ? await revokeSessionsOnProfile(tx, auth.userId, profile.id) : [];
        // Watch history, My List, ratings cascade.
        await tx.delete(profiles).where(and(eq(profiles.id, profile.id), eq(profiles.userId, auth.userId)));
        return { isKids: profile.isKids, restricted: restrictedProfile, signedOut };
      });
      if (signedOut.length) await settleRevokedSessions(app, auth.userId, signedOut, 'profile_deleted');
      await app.services.audit.record({
        actorUserId: auth.userId,
        action: 'profile.delete',
        targetType: 'profile',
        targetId: request.params.id,
        ip: request.ip,
        ...(restricted ? { meta: { isKids, restricted, revokedSessions: signedOut.length } } : {}),
      });
      return { ok: true as const };
    },
  );

  app.get('/profiles/avatars', { schema: { response: { 200: AvatarList } } }, async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=3600');
    return {
      avatars: AVATARS.map((a) => ({ key: a.key, url: avatarUrl(a.key), category: a.category, label: a.label })),
    };
  });

  app.get(
    '/profiles/avatars/:key.svg',
    { schema: { params: z.object({ key: AvatarKey }) } },
    async (request, reply) => {
      const avatar = getRenderedAvatar(request.params.key);
      if (!avatar) throw errors.notFound('Avatar');
      reply
        .header('cache-control', AVATAR_CACHE_CONTROL)
        .header('etag', avatar.etag)
        .header('x-content-type-options', 'nosniff')
        // SVG opened directly in a tab must not be able to run anything.
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      if (etagMatches(request.headers['if-none-match'], avatar.etag)) return reply.code(304).send();
      return reply.type('image/svg+xml; charset=utf-8').send(avatar.svg);
    },
  );
};

/** `If-None-Match` may list several (possibly weak) validators, or `*`. */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((v) => {
    const tag = v.trim();
    return tag === '*' || tag === etag || tag === `W/${etag}`;
  });
}

export default profilesModule;
