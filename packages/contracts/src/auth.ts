import { z } from 'zod';
import { InviteCode, SubscriptionSummary } from './access';
import { Id, IsoDateTime } from './common';
import { Platform, Quality, UserRole } from './enums';
import { Profile } from './profiles';

/** Contracts for the `auth` domain. Owned by apps/server/src/modules/auth. See docs/API.md. */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 256;

/** Name of the httpOnly cookie holding the refresh token for web clients (`X-Client: web`). */
export const REFRESH_COOKIE_NAME = 'vc_refresh';

/** Device authorization ("enter this code on your phone") timings. */
export const DEVICE_CODE_TTL_SECONDS = 900;
export const DEVICE_CODE_INTERVAL_SECONDS = 5;

/** Email input: trimmed + lower-cased before validation (accounts are stored lower-cased). */
export const EmailAddress = z.string().trim().toLowerCase().max(254).email();

/** A password being chosen (register / reset / change). */
export const NewPassword = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

/** A password being checked (login / confirmation). Never validated beyond length to avoid leaking policy. */
export const PasswordInput = z.string().min(1).max(PASSWORD_MAX_LENGTH);

/** Describes the client installation signing in (shown in "Manage devices"). */
export const DeviceInfo = z.object({
  name: z.string().trim().min(1).max(100),
  platform: Platform,
  appVersion: z.string().trim().max(40).optional(),
});
export type DeviceInfo = z.input<typeof DeviceInfo>;

export const MeUser = z.object({
  id: Id,
  email: z.string(),
  displayName: z.string().nullable(),
  role: UserRole,
  createdAt: IsoDateTime,
});
export type MeUser = z.infer<typeof MeUser>;

/**
 * Returned by register / login / refresh / profile selection / device-code poll.
 * `refreshToken` is omitted for web clients (it lives in the httpOnly `vc_refresh` cookie) and on profile
 * selection (the refresh token does not change).
 */
export const AuthTokens = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  /** Access token lifetime in seconds. */
  expiresIn: z.number().int(),
  user: MeUser,
  /** Profile selected in this session (`pid` claim), null until one is chosen. */
  profileId: Id.nullable(),
});
export type AuthTokens = z.infer<typeof AuthTokens>;

/** What the account may do now, from its access level (see access.ts). */
export const EntitlementsSummary = z.object({
  /** May browse and play. False: the account has no access level; the server owner has to give one. */
  active: z.boolean(),
  /** Name of the access level. */
  planName: z.string().nullable(),
  maxStreams: z.number().int(),
  maxProfiles: z.number().int(),
  maxQuality: Quality,
  downloadsEnabled: z.boolean(),
  /** Owners/admins: always entitled on their own server. */
  isStaff: z.boolean(),
});
export type EntitlementsSummary = z.infer<typeof EntitlementsSummary>;

/** GET /auth/me */
export const Me = z.object({
  user: MeUser,
  profile: Profile.nullable(),
  subscription: SubscriptionSummary.nullable(),
  entitlements: EntitlementsSummary,
  deviceId: Id,
});
export type Me = z.infer<typeof Me>;

/** POST /auth/register */
export const RegisterRequest = z.object({
  email: EmailAddress,
  password: NewPassword,
  displayName: z.string().trim().min(1).max(60).optional(),
  device: DeviceInfo,
  /**
   * Code of an invite link. Lets the person join while sign-ups are closed, and gives the account the invite's
   * access level. Unknown, used-up or expired codes → 404 `invite_invalid`.
   */
  inviteCode: InviteCode.optional(),
});
export type RegisterRequest = z.input<typeof RegisterRequest>;

/** POST /auth/login */
export const LoginRequest = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: PasswordInput,
  device: DeviceInfo,
});
export type LoginRequest = z.input<typeof LoginRequest>;

/** POST /auth/refresh — web clients send `{}` and rely on the `vc_refresh` cookie. */
export const RefreshRequest = z.object({
  refreshToken: z.string().min(1).max(512).optional(),
});
export type RefreshRequest = z.input<typeof RefreshRequest>;

/** POST /auth/logout */
export const LogoutRequest = z.object({});
export type LogoutRequest = z.input<typeof LogoutRequest>;

/** POST /auth/profile — select the active profile; `pin` is required when the profile is locked. */
export const SelectProfileRequest = z.object({
  profileId: Id,
  pin: z.string().max(16).optional(),
});
export type SelectProfileRequest = z.input<typeof SelectProfileRequest>;

/** POST /auth/password/forgot */
export const ForgotPasswordRequest = z.object({ email: EmailAddress });
export type ForgotPasswordRequest = z.input<typeof ForgotPasswordRequest>;

/** POST /auth/password/reset */
export const ResetPasswordRequest = z.object({
  token: z.string().min(1).max(512),
  password: NewPassword,
});
export type ResetPasswordRequest = z.input<typeof ResetPasswordRequest>;

/** POST /auth/password/change */
export const ChangePasswordRequest = z.object({
  currentPassword: PasswordInput,
  newPassword: NewPassword,
});
export type ChangePasswordRequest = z.input<typeof ChangePasswordRequest>;

/** PATCH /auth/account — `currentPassword` is required when changing the email address. */
export const UpdateAccountRequest = z.object({
  displayName: z.string().trim().min(1).max(60).nullable().optional(),
  email: EmailAddress.optional(),
  currentPassword: PasswordInput.optional(),
});
export type UpdateAccountRequest = z.input<typeof UpdateAccountRequest>;

/** POST /auth/device-code — a TV starts the sign-in-by-code flow. */
export const DeviceCodeRequest = z.object({ device: DeviceInfo });
export type DeviceCodeRequest = z.input<typeof DeviceCodeRequest>;

export const DeviceCodeResponse = z.object({
  /** Secret the TV keeps and polls with. */
  deviceCode: z.string(),
  /** Short code the user types on the activation page, e.g. "BCDF-GH23". */
  userCode: z.string(),
  verificationUrl: z.string(),
  /** Activation URL with the code pre-filled (render as a QR code). */
  verificationUrlComplete: z.string(),
  expiresIn: z.number().int(),
  /** Minimum seconds between polls. */
  interval: z.number().int(),
});
export type DeviceCodeResponse = z.infer<typeof DeviceCodeResponse>;

/** POST /auth/device-code/poll */
export const DeviceCodePollRequest = z.object({ deviceCode: z.string().min(1).max(512) });
export type DeviceCodePollRequest = z.input<typeof DeviceCodePollRequest>;

/** GET /auth/device-code/{userCode} — what the confirmation screen shows. */
export const DeviceCodeInfo = z.object({
  userCode: z.string(),
  deviceName: z.string(),
  platform: Platform,
  expiresAt: IsoDateTime,
});
export type DeviceCodeInfo = z.infer<typeof DeviceCodeInfo>;

export const DeviceCodeParams = z.object({ userCode: z.string().min(1).max(32) });
export type DeviceCodeParams = z.infer<typeof DeviceCodeParams>;

/** POST /auth/device-code/approve — `approve: false` denies the request. */
export const DeviceCodeApproveRequest = z.object({
  userCode: z.string().trim().min(1).max(32),
  approve: z.boolean(),
});
export type DeviceCodeApproveRequest = z.input<typeof DeviceCodeApproveRequest>;
