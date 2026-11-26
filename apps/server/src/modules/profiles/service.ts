import { and, asc, eq } from 'drizzle-orm';
import { KIDS_DEFAULT_MATURITY, PROFILE_NAME_MAX_LENGTH, type Profile } from '@viaucloudy/contracts';
import { API_PREFIX } from '../../app';
import type { DbOrTx } from '../../db/client';
import { profiles } from '../../db/schema';
import { errors } from '../../lib/errors';
import { DEFAULT_AVATAR_KEY, isAvatarKey, pickAvatar } from './avatars';

type ProfileRow = typeof profiles.$inferSelect;

/** Highest maturity level a kids profile may ever have. */
export const KIDS_MAX_MATURITY = KIDS_DEFAULT_MATURITY;
export const ADULT_DEFAULT_MATURITY = 18;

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

/**
 * True when the request's session has a **kids profile** selected. Such sessions are for watching only: they may
 * tweak their own profile's cosmetic preferences but cannot create or delete profiles, loosen parental controls
 * (turn kids mode off, raise the maturity level), edit other profiles, or sign in other devices by code. Otherwise a
 * PIN lock on the grown-ups' profiles would be trivial to sidestep — create a fresh adult profile, flip `isKids`
 * off, or approve a TV code whose new session starts without a profile.
 */
export async function isKidsSession(db: DbOrTx, auth: { userId: string; profileId: string | null }): Promise<boolean> {
  if (!auth.profileId) return false;
  const [row] = await db
    .select({ isKids: profiles.isKids })
    .from(profiles)
    .where(and(eq(profiles.id, auth.profileId), eq(profiles.userId, auth.userId)))
    .limit(1);
  return row?.isKids ?? false;
}

export const kidsProfileForbidden = (what: string) =>
  errors.forbidden(`${what} is not available on a kids profile. Switch to another profile first.`);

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
