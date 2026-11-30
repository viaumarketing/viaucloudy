import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { ErrorCodes } from '@viaucloudy/contracts';
import { profiles, sessions, users } from '../db/schema';
import { AppError, errors } from '../lib/errors';
import { isRestrictedSession, restrictedProfileForbidden } from '../modules/profiles/service';
import type { RequestAuth } from '../types/fastify';

/** Short cache so revoked sessions / disabled users are rejected within seconds without a DB hit per request. */
const SESSION_CACHE_MS = 10_000;

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim() || null;
  return null;
}

export default fp(
  async function authPlugin(app: FastifyInstance) {
    const sessionCache = new Map<string, { ok: boolean; role: string | null; expires: number }>();

    /**
     * A token is only honoured while its session is live, the account is enabled and the account still has the
     * role the token was minted with — after a role change (admin dashboard) old tokens get 401, so clients
     * refresh and receive a token with the current role instead of keeping revoked staff rights until expiry.
     */
    async function sessionIsValid(sessionId: string, userId: string, role: string): Promise<boolean> {
      const hit = sessionCache.get(sessionId);
      if (hit && hit.expires > Date.now()) return hit.ok && hit.role === role;
      const [row] = await app.db
        .select({ id: sessions.id, role: users.role })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt), isNull(users.disabledAt)));
      const ok = !!row;
      sessionCache.set(sessionId, { ok, role: row?.role ?? null, expires: Date.now() + SESSION_CACHE_MS });
      if (sessionCache.size > 5000) sessionCache.clear();
      return ok && row!.role === role;
    }

    async function resolve(request: FastifyRequest): Promise<RequestAuth | null> {
      const token = bearerToken(request);
      if (!token) return null;
      let claims;
      try {
        claims = await app.services.tokens.verifyAccess(token);
      } catch {
        return null;
      }
      if (!(await sessionIsValid(claims.sid, claims.sub, claims.role))) return null;
      return {
        userId: claims.sub,
        role: claims.role,
        sessionId: claims.sid,
        deviceId: claims.did,
        profileId: claims.pid ?? null,
      };
    }

    app.decorateRequest('auth', null);
    app.decorateRequest('profile', null);
    app.decorateRequest('entitlements', null);

    /** Lets other modules (sign-out, disable user) drop cached session validity immediately. */
    app.decorate('invalidateSessionCache', (sessionId?: string) => {
      if (sessionId) sessionCache.delete(sessionId);
      else sessionCache.clear();
    });

    app.decorate('authenticate', async (request: FastifyRequest) => {
      const auth = await resolve(request);
      if (!auth) throw errors.unauthorized();
      request.auth = auth;
    });

    app.decorate('authenticateOptional', async (request: FastifyRequest) => {
      request.auth = await resolve(request);
    });

    /**
     * Staff rights belong to the grown-ups of a staff account, not to every profile on it: a session that has a
     * restricted profile selected (kids, below 18+) gets 403 on every admin / owner route, so a child on the
     * owner's TV cannot re-rate titles, grant plans or read the customer list by calling the API directly. The
     * session's current selection counts, not only the profile the token names: an earlier token without a profile
     * is refused too once the session switched to a kids profile, and so is a token naming a deleted profile or one
     * PIN-locked after it was selected (see `isRestrictedSession`). One primary-key lookup per admin request,
     * deliberately not the session-validity cache above, so a switch, a PIN or a lowered level applies at once.
     */
    async function refuseRestrictedProfile(auth: RequestAuth): Promise<void> {
      if (await isRestrictedSession(app.db, auth)) throw restrictedProfileForbidden('The admin dashboard');
    }

    app.decorate('requireAdmin', async (request: FastifyRequest) => {
      if (!request.auth) throw errors.unauthorized();
      if (request.auth.role !== 'admin' && request.auth.role !== 'owner') throw errors.forbidden('Admin access required');
      await refuseRestrictedProfile(request.auth);
    });

    app.decorate('requireOwner', async (request: FastifyRequest) => {
      if (!request.auth) throw errors.unauthorized();
      if (request.auth.role !== 'owner') throw errors.forbidden('Owner access required');
      await refuseRestrictedProfile(request.auth);
    });

    app.decorate('requireProfile', async (request: FastifyRequest) => {
      if (!request.auth) throw errors.unauthorized();
      if (!request.auth.profileId) throw new AppError(403, ErrorCodes.profileRequired, 'Select a profile first');
      const [profile] = await app.db
        .select({
          id: profiles.id,
          name: profiles.name,
          isKids: profiles.isKids,
          maturityLevel: profiles.maturityLevel,
          language: profiles.language,
          locked: sql<boolean>`${profiles.pinHash} is not null`,
          selected: sessions.profileId,
        })
        .from(profiles)
        .leftJoin(sessions, eq(sessions.id, request.auth.sessionId))
        .where(and(eq(profiles.id, request.auth.profileId), eq(profiles.userId, request.auth.userId)));
      if (!profile) throw new AppError(403, ErrorCodes.profileRequired, 'Select a profile first');
      // A PIN-locked profile is only honoured while the session still has it selected: setting a PIN clears the
      // selection on the account's other devices (an 18+ profile; on a kids or teen profile they are signed out),
      // and their access tokens must stop at once, not in 15 minutes.
      if (profile.locked && profile.selected !== profile.id) {
        throw new AppError(403, ErrorCodes.profileRequired, 'Select a profile first');
      }
      const { locked: _locked, selected: _selected, ...rest } = profile;
      request.profile = rest;
    });

    app.decorate('requireEntitlement', async (request: FastifyRequest) => {
      if (!request.auth) throw errors.unauthorized();
      const entitlements = await app.services.entitlements.getForUser(request.auth.userId);
      if (!entitlements.active) {
        throw new AppError(403, ErrorCodes.subscriptionRequired, 'An active subscription is required');
      }
      request.entitlements = entitlements;
    });
  },
  { name: 'auth' },
);

declare module 'fastify' {
  interface FastifyInstance {
    invalidateSessionCache: (sessionId?: string) => void;
  }
}
