import { and, asc, eq, sql } from 'drizzle-orm';
import { ADULT_MATURITY, isRestrictedProfile, KIDS_DEFAULT_MATURITY, PROFILE_NAME_MAX_LENGTH, type Profile } from '@viaucloudy/contracts';
import { API_PREFIX } from '../../app';
import type { DbOrTx } from '../../db/client';
import { profiles, sessions } from '../../db/schema';
import { errors } from '../../lib/errors';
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
 * A token still naming a PIN-locked profile that its session no longer has selected (the PIN was set after the
 * selection, see PUT /profiles/{id}/pin) counts as restricted too, until it expires.
 */
export async function isRestrictedSession(
  db: DbOrTx,
  auth: { userId: string; profileId: string | null; sessionId: string },
): Promise<boolean> {
  if (!auth.profileId) return false;
  const [row] = await db
    .select({
      isKids: profiles.isKids,
      maturityLevel: profiles.maturityLevel,
      locked: sql<boolean>`${profiles.pinHash} is not null`,
      selected: sessions.profileId,
    })
    .from(profiles)
    .leftJoin(sessions, eq(sessions.id, auth.sessionId))
    .where(and(eq(profiles.id, auth.profileId), eq(profiles.userId, auth.userId)))
    .limit(1);
  if (!row) return false;
  if (row.locked && row.selected !== auth.profileId) return true;
  return isRestrictedProfile(row);
}

export const restrictedProfileForbidden = (what: string) =>
  errors.forbidden(`${what} is not available on a restricted profile. Switch to another profile first.`);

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
