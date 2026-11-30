import { and, asc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  ADULT_MATURITY,
  ErrorCodes,
  isRestrictedProfile,
  KIDS_DEFAULT_MATURITY,
  PROFILE_NAME_MAX_LENGTH,
  RESTRICTED_PROFILE_DETAILS,
  type Profile,
} from '@viaucloudy/contracts';
import { API_PREFIX } from '../../app';
import type { DbOrTx } from '../../db/client';
import { profiles, sessions } from '../../db/schema';
import { AppError } from '../../lib/errors';
import { DEFAULT_AVATAR_KEY, isAvatarKey, pickAvatar } from './avatars';

type ProfileRow = typeof profiles.$inferSelect;

/** Highest maturity level a kids profile may ever have. */
export const KIDS_MAX_MATURITY = KIDS_DEFAULT_MATURITY;
export const ADULT_DEFAULT_MATURITY = ADULT_MATURITY;

export const avatarUrl = (key: string): string => `${API_PREFIX}/profiles/avatars/${key}.svg`;

/** Public JSON for a profile. Never exposes the PIN hash. */
export function serializeProfile(p: ProfileRow): Profile {
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    // Unknown keys (e.g. an avatar retired from the set) fall back to the default artwork.
    avatarUrl: avatarUrl(isAvatarKey(p.avatar) ? p.avatar : DEFAULT_AVATAR_KEY),
    isKids: p.isKids,
    maturityLevel: p.maturityLevel,
    hasPin: p.pinHash !== null,
    language: p.language,
    subtitleLanguage: p.subtitleLanguage,
    audioLanguage: p.audioLanguage,
    autoplayNextEpisode: p.autoplayNextEpisode,
    autoplayPreviews: p.autoplayPreviews,
  };
}

/** Kids profiles default to 7+ and can never be raised above it; others default to 18+. */
export function effectiveMaturity(isKids: boolean, requested: number | undefined, current?: number): number {
  const level = requested ?? current ?? (isKids ? KIDS_MAX_MATURITY : ADULT_DEFAULT_MATURITY);
  return isKids ? Math.min(level, KIDS_MAX_MATURITY) : level;
}

export async function listProfiles(db: DbOrTx, userId: string): Promise<ProfileRow[]> {
  return db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .orderBy(asc(profiles.sortOrder), asc(profiles.createdAt), asc(profiles.id));
}

/** Profiles with parental restrictions: kids profiles and profiles below the top maturity level (e.g. 13+). */
export { isRestrictedProfile };

/**
 * True when the request's session has a **restricted profile** selected: a kids profile, or any profile with a
 * maturity level below 18+ (a teen's 13+ profile). Such sessions are for watching only: they may tweak their own
 * profile's cosmetic preferences and tighten its restrictions, but cannot create or delete profiles, loosen
 * parental controls (turn kids mode off, raise the maturity level), edit other profiles, sign in other devices
 * by code or manage the subscription. Otherwise the restriction — and the PIN locks on the grown-ups' profiles —
 * would be trivial to sidestep: create a fresh 18+ profile, raise one's own level, or approve a TV code whose
 * new session starts without a profile.
 *
 * Both the profile the access token names and the profile the session has selected **now** count: an access
 * token lives up to 15 minutes, and the session may have moved on since it was issued. So a session is restricted
 * when either of them is a restricted profile — an earlier token without a profile (or of an unlocked adult
 * profile) stops counting as a grown-up's the moment the session switches to a kids profile. It fails closed: a
 * token naming a profile that no longer exists, or a PIN-locked profile its session no longer has selected (the
 * PIN was set after the selection, see PUT /profiles/{id}/pin), counts as restricted until it expires; the
 * client's next refresh carries the session's current selection (app-core clients refresh on such a 403 by
 * themselves and send the request again: `SessionStore.recoverRefusedProfile`).
 *
 * One primary-key lookup of the session (and the two profiles), never cached, so a switch, a PIN or a lowered
 * maturity level applies at once.
 */
export async function isRestrictedSession(
  db: DbOrTx,
  auth: { userId: string; profileId: string | null; sessionId: string },
): Promise<boolean> {
  const selected = alias(profiles, 'selected_profile');
  const named = alias(profiles, 'token_profile');
  const [row] = await db
    .select({
      selectedId: sessions.profileId,
      selectedIsKids: selected.isKids,
      selectedMaturity: selected.maturityLevel,
      namedId: named.id,
      namedIsKids: named.isKids,
      namedMaturity: named.maturityLevel,
      namedLocked: sql<boolean>`${named.pinHash} is not null`,
    })
    .from(sessions)
    .leftJoin(selected, and(eq(selected.id, sessions.profileId), eq(selected.userId, sessions.userId)))
    .leftJoin(named, auth.profileId ? and(eq(named.id, auth.profileId), eq(named.userId, auth.userId)) : sql`false`)
    .where(and(eq(sessions.id, auth.sessionId), eq(sessions.userId, auth.userId)))
    .limit(1);
  // The session is gone (signed out since the token was checked): grant nothing.
  if (!row) return true;
  // The session's current selection governs every token of it, also ones issued before the switch.
  if (row.selectedId !== null) {
    if (row.selectedIsKids === null || row.selectedMaturity === null) return true;
    if (isRestrictedProfile({ isKids: row.selectedIsKids, maturityLevel: row.selectedMaturity })) return true;
  }
  if (!auth.profileId) return false;
  // The token names a profile that was deleted since: nothing says it was a grown-up's.
  if (row.namedId === null || row.namedIsKids === null || row.namedMaturity === null) return true;
  if (isRestrictedProfile({ isKids: row.namedIsKids, maturityLevel: row.namedMaturity })) return true;
  // PIN-locked after the token was issued, and no longer the session's selection.
  return row.namedLocked && row.selectedId !== auth.profileId;
}

/** The 403 for a restricted profile session; `details.reason` is `restricted_profile` (contracts). */
export const restrictedProfileForbidden = (what: string) =>
  new AppError(
    403,
    ErrorCodes.forbidden,
    `${what} is not available on a restricted profile. Switch to another profile first.`,
    { ...RESTRICTED_PROFILE_DETAILS },
  );

/** Name for the first profile of a new account: the display name, else the email's local part. */
export function defaultProfileName(displayName: string | null | undefined, email: string): string {
  const base = (displayName?.trim() || email.split('@')[0] || 'Me').trim();
  return base.slice(0, PROFILE_NAME_MAX_LENGTH) || 'Me';
}

/** Creates the account's first profile (registration, admin "create user"). */
export async function createDefaultProfile(db: DbOrTx, userId: string, name: string, language?: string): Promise<ProfileRow> {
  const [row] = await db
    .insert(profiles)
    .values({
      userId,
      name,
      avatar: pickAvatar([], false),
      maturityLevel: ADULT_DEFAULT_MATURITY,
      sortOrder: 0,
      ...(language ? { language } : {}),
    })
    .returning();
  return row!;
}
