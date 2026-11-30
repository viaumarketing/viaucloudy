import { z } from 'zod';

/**
 * Maturity levels (age buckets). Profiles store a *maximum* level; titles store their level.
 *   0  = All ages        (G, TV-Y, TV-G, U)
 *   7  = Older kids       (PG, TV-Y7, TV-Y7-FV, TV-PG)
 *   13 = Teens            (PG-13, TV-14, 12, 12A)
 *   16 = Young adults     (15, 16, FSK 16)
 *   18 = Adults           (R, NC-17, TV-MA, 18, X)
 * Unknown / unrated content is treated as 18 so kids profiles never see it unless an admin sets a rating.
 */
export const MATURITY_LEVELS = [0, 7, 13, 16, 18] as const;
export const MaturityLevel = z.union([z.literal(0), z.literal(7), z.literal(13), z.literal(16), z.literal(18)]);
export type MaturityLevel = z.infer<typeof MaturityLevel>;

export const MATURITY_LABELS: Record<MaturityLevel, string> = {
  0: 'All',
  7: '7+',
  13: '13+',
  16: '16+',
  18: '18+',
};

export const UNRATED_MATURITY: MaturityLevel = 18;
export const KIDS_DEFAULT_MATURITY: MaturityLevel = 7;
/** The top level: a profile at it that is not a kids profile has no parental restrictions. */
export const ADULT_MATURITY: MaturityLevel = 18;

/**
 * A **restricted** profile has parental restrictions: a kids profile, or any profile below 18+ (e.g. a teen's
 * 13+). Sessions on one are for watching: the server refuses profile management (beyond personalising and
 * tightening the own profile), TV sign-in approval, billing changes and the admin API from them (403
 * `forbidden` with `details: RESTRICTED_PROFILE_DETAILS`). Clients hide those controls for such sessions.
 */
export const isRestrictedProfile = (p: { isKids: boolean; maturityLevel: number }): boolean =>
  p.isKids || p.maturityLevel < ADULT_MATURITY;

/**
 * `details` of the 403 `forbidden` answered to a restricted profile session (see `isRestrictedProfile`; a token
 * still naming a profile that was PIN-locked after it was selected counts too). Lets a client tell "switch to
 * another profile" apart from other refusals without reading the message.
 */
export const RESTRICTED_PROFILE_DETAILS = { reason: 'restricted_profile' } as const;
export type RestrictedProfileDetails = typeof RESTRICTED_PROFILE_DETAILS;

const RATING_TABLE: Record<string, MaturityLevel> = {
  // US film (MPA)
  G: 0,
  PG: 7,
  'PG-13': 13,
  R: 18,
  'NC-17': 18,
  // US TV
  'TV-Y': 0,
  'TV-G': 0,
  'TV-Y7': 7,
  'TV-Y7-FV': 7,
  'TV-PG': 7,
  'TV-14': 13,
  'TV-MA': 18,
  // UK (BBFC)
  U: 0,
  UC: 0,
  '12': 13,
  '12A': 13,
  '15': 16,
  '18': 18,
  R18: 18,
  // Generic / other common certifications
  '0': 0,
  '6': 7,
  '7': 7,
  '10': 7,
  '13': 13,
  '14': 13,
  '16': 16,
  X: 18,
  NR: 18,
  'NOT RATED': 18,
  UNRATED: 18,
};

/** Normalise a certification string (any country) into a maturity level. */
export function maturityFromRating(rating: string | null | undefined): MaturityLevel {
  if (!rating) return UNRATED_MATURITY;
  const key = rating
    .trim()
    .toUpperCase()
    .replace(/^(FSK|USK|KIJKWIJZER|CNC)[\s-]*/u, '')
    .replace(/\+$/u, '');
  return RATING_TABLE[key] ?? UNRATED_MATURITY;
}

/** True when content with `titleLevel` may be shown to a profile allowing up to `profileMax`. */
export const isAllowedForProfile = (titleLevel: number, profileMax: number): boolean => titleLevel <= profileMax;
