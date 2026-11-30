import type { UserRole } from '@viaucloudy/contracts';
import type { onRequestHookHandler } from 'fastify';
import type { AppConfig } from '../config';
import type { Db } from '../db/client';
import type { Services } from '../services';
import type { Entitlements } from '../services/entitlements';

export interface RequestAuth {
  userId: string;
  role: UserRole;
  sessionId: string;
  deviceId: string;
  /** Selected profile (from the access token `pid` claim). Null until the client selects a profile. */
  profileId: string | null;
}

export interface RequestProfile {
  id: string;
  name: string;
  isKids: boolean;
  /** Max maturity level this profile may watch. */
  maturityLevel: number;
  language: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
    db: Db;
    services: Services;
    /** onRequest hook: requires a valid access token. Sets request.auth. */
    authenticate: onRequestHookHandler;
    /** onRequest hook: like authenticate but never fails; request.auth stays null when absent/invalid. */
    authenticateOptional: onRequestHookHandler;
    /**
     * onRequest hook (after authenticate): requires role owner/admin, from a session without a restricted profile
     * selected (403 `forbidden` with `details.reason: 'restricted_profile'` otherwise).
     */
    requireAdmin: onRequestHookHandler;
    /** onRequest hook (after authenticate): requires role owner, from a session without a restricted profile selected. */
    requireOwner: onRequestHookHandler;
    /** onRequest hook (after authenticate): requires a selected profile. Sets request.profile. */
    requireProfile: onRequestHookHandler;
    /** onRequest hook (after authenticate): requires active entitlements. Sets request.entitlements. */
    requireEntitlement: onRequestHookHandler;
  }

  interface FastifyRequest {
    auth: RequestAuth | null;
    profile: RequestProfile | null;
    entitlements: Entitlements | null;
  }
}
