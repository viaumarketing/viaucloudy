import { z } from 'zod';
import { Id } from './common';
import { MaturityLevel } from './maturity';

/** Contracts for the `profiles` domain. Owned by apps/server/src/modules/profiles. See docs/API.md. */

/** Maximum number of characters in a profile name. */
export const PROFILE_NAME_MAX_LENGTH = 30;

export const ProfileName = z.string().trim().min(1).max(PROFILE_NAME_MAX_LENGTH);

/** BCP-47-ish language tag used for UI / audio / subtitle preferences, e.g. "en", "pt-BR", "spa". */
export const ProfileLanguage = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/, 'Expected a language code such as "en" or "pt-BR"');

/** A profile lock: exactly four digits. */
export const ProfilePin = z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits');

/** Key into the built-in avatar set (GET /profiles/avatars). */
export const AvatarKey = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const AvatarCategory = z.enum(['clouds', 'creatures', 'space', 'bots', 'kids']);
export type AvatarCategory = z.infer<typeof AvatarCategory>;

/** A viewer profile inside an account ("Who's watching?"). The PIN hash is never exposed — only `hasPin`. */
export const Profile = z.object({
  id: Id,
  name: z.string(),
  avatar: z.string(),
  /** Path of the avatar image (`/api/v1/profiles/avatars/{key}.svg`); resolve against the server origin. */
  avatarUrl: z.string(),
  isKids: z.boolean(),
  /** Highest maturity level this profile may watch (0, 7, 13, 16, 18). Kids profiles never exceed 7. */
  maturityLevel: z.number().int(),
  hasPin: z.boolean(),
  language: z.string(),
  /** Preferred subtitle language, null = subtitles off. */
  subtitleLanguage: z.string().nullable(),
  /** Preferred audio language, null = the title's original/default track. */
  audioLanguage: z.string().nullable(),
  autoplayNextEpisode: z.boolean(),
  autoplayPreviews: z.boolean(),
});
export type Profile = z.infer<typeof Profile>;

/** GET /profiles */
export const ProfileList = z.array(Profile);
export type ProfileList = z.infer<typeof ProfileList>;

/** POST /profiles */
export const CreateProfileRequest = z.object({
  name: ProfileName,
  avatar: AvatarKey.optional(),
  isKids: z.boolean().optional(),
  /** Defaults to 18 (7 for kids profiles). Kids profiles are capped at 7. */
  maturityLevel: MaturityLevel.optional(),
  language: ProfileLanguage.optional(),
});
export type CreateProfileRequest = z.input<typeof CreateProfileRequest>;

/** PATCH /profiles/{id} — every field optional. */
export const UpdateProfileRequest = z.object({
  name: ProfileName.optional(),
  avatar: AvatarKey.optional(),
  isKids: z.boolean().optional(),
  maturityLevel: MaturityLevel.optional(),
  language: ProfileLanguage.optional(),
  subtitleLanguage: ProfileLanguage.nullable().optional(),
  audioLanguage: ProfileLanguage.nullable().optional(),
  autoplayNextEpisode: z.boolean().optional(),
  autoplayPreviews: z.boolean().optional(),
});
export type UpdateProfileRequest = z.input<typeof UpdateProfileRequest>;

/** PUT /profiles/{id}/pin — `pin: null` removes the lock. The account password is always required. */
export const SetProfilePinRequest = z.object({
  pin: ProfilePin.nullable(),
  password: z.string().min(1).max(256),
});
export type SetProfilePinRequest = z.input<typeof SetProfilePinRequest>;

export const ProfileParams = z.object({ id: Id });
export type ProfileParams = z.infer<typeof ProfileParams>;

/** One built-in avatar. `url` is the SVG path (`/api/v1/profiles/avatars/{key}.svg`). */
export const Avatar = z.object({
  key: z.string(),
  url: z.string(),
  category: AvatarCategory,
  /** Short accessible description, e.g. "Sleepy cloud". */
  label: z.string(),
});
export type Avatar = z.infer<typeof Avatar>;

/** GET /profiles/avatars */
export const AvatarList = z.object({ avatars: z.array(Avatar) });
export type AvatarList = z.infer<typeof AvatarList>;
