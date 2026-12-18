import { z } from 'zod';
import { Id, IsoDateTime } from './common';
import { Quality, SubscriptionProvider, SubscriptionStatus } from './enums';

/**
 * Contracts for the `access` domain. Owned by apps/server/src/modules/access. See docs/API.md.
 *
 * Vyntrix servers never charge their viewers: the owner decides who may watch. An *access level* (stored as a
 * `plan`, so the API keeps that word) sets how many screens, which picture quality and which libraries an
 * account gets. A viewer's *access* (stored as a `subscription`) links the account to a level, until an
 * optional end date. Owners and admins always have full access to their own server.
 *
 * Accounts get access from an admin (the dashboard), from an invite link (`/admin/invites`), or, when the
 * owner opens sign-ups, from the default level.
 */

/** An access level as a viewer sees it (their own one, in /auth/me). */
export const Plan = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  maxStreams: z.number().int(),
  maxProfiles: z.number().int(),
  maxQuality: Quality,
  downloadsEnabled: z.boolean(),
  maxDownloadDevices: z.number().int(),
  /** Names of included libraries when the level is restricted; null = all libraries. */
  libraryNames: z.array(z.string()).nullable(),
});
export type Plan = z.infer<typeof Plan>;

/** An account's access: which level, since when and until when. */
export const SubscriptionSummary = z.object({
  id: z.string().uuid(),
  plan: Plan,
  /**
   * `manual`: given by an admin or an invite link. `free`: the default level, given at sign-up. `stripe`: bought
   * in an earlier version, when servers could sell plans (kept until its paid period ends).
   */
  provider: SubscriptionProvider,
  status: SubscriptionStatus,
  /** When the access ends; null = no end date. */
  currentPeriodEnd: IsoDateTime.nullable(),
});
export type SubscriptionSummary = z.infer<typeof SubscriptionSummary>;

// ---------------------------------------------------------------------------------------------------------
// Admin endpoints (/admin/plans, /admin/users/{id}/subscription, /admin/invites) — role admin/owner
// ---------------------------------------------------------------------------------------------------------

/** URL-safe level identifier, e.g. "family" or "movies-only". */
export const PlanSlug = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes');

/** An access level as managed in the admin dashboard. */
export const AdminPlan = Plan.extend({
  /**
   * Inactive levels are not offered by invite links or at sign-up (and cannot be the default); an admin can still
   * give one by hand, and accounts that have one keep it.
   */
  isActive: z.boolean(),
  /** New accounts that sign up on their own (open sign-ups) get this level. At most one level is the default. */
  isDefault: z.boolean(),
  sortOrder: z.number().int(),
  restrictLibraries: z.boolean(),
  /** Libraries linked to the level (only enforced when `restrictLibraries` is true). */
  libraryIds: z.array(z.string().uuid()),
  /** Accounts that have this level now. */
  subscriberCount: z.number().int(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AdminPlan = z.infer<typeof AdminPlan>;

export const AdminPlanList = z.array(AdminPlan);
export type AdminPlanList = z.infer<typeof AdminPlanList>;

/** Editable level fields (shared by create + update). */
const planFields = {
  slug: PlanSlug,
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(1000).nullable(),
  maxStreams: z.number().int().min(1).max(20),
  maxProfiles: z.number().int().min(1).max(10),
  maxQuality: Quality,
  downloadsEnabled: z.boolean(),
  maxDownloadDevices: z.number().int().min(0).max(50),
  restrictLibraries: z.boolean(),
  libraryIds: z.array(Id).max(200),
  isActive: z.boolean(),
  isDefault: z.boolean(),
  sortOrder: z.number().int().min(-100_000).max(100_000),
};

/** POST /admin/plans */
export const CreatePlanRequest = z.object({
  ...planFields,
  description: planFields.description.default(null),
  maxStreams: planFields.maxStreams.default(2),
  maxProfiles: planFields.maxProfiles.default(5),
  maxQuality: planFields.maxQuality.default('1080p'),
  downloadsEnabled: planFields.downloadsEnabled.default(false),
  maxDownloadDevices: planFields.maxDownloadDevices.default(0),
  restrictLibraries: planFields.restrictLibraries.default(false),
  libraryIds: planFields.libraryIds.default([]),
  isActive: planFields.isActive.default(true),
  isDefault: planFields.isDefault.default(false),
  sortOrder: planFields.sortOrder.default(0),
});
export type CreatePlanRequest = z.infer<typeof CreatePlanRequest>;
/** What a client sends to POST /admin/plans (fields with defaults may be omitted). */
export type CreatePlanInput = z.input<typeof CreatePlanRequest>;

/**
 * PATCH /admin/plans/{id} — any subset of fields. `isDefault: true` moves the default from the level that had
 * it; an inactive level cannot be the default.
 */
export const UpdatePlanRequest = z.object(planFields).partial();
export type UpdatePlanRequest = z.infer<typeof UpdatePlanRequest>;
export type UpdatePlanInput = z.input<typeof UpdatePlanRequest>;

/** POST /admin/users/{id}/subscription — give an account an access level (replaces the one it has). */
export const GrantSubscriptionRequest = z.object({
  planId: Id,
  /** When the access ends; null/omitted = no end date. Must be in the future. */
  currentPeriodEnd: IsoDateTime.nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type GrantSubscriptionRequest = z.infer<typeof GrantSubscriptionRequest>;

// ---------------------------------------------------------------------------------------------------------
// Invite links — /admin/invites (admin/owner), /invites/{code} (public), /invites/redeem (signed in)
// ---------------------------------------------------------------------------------------------------------

/** The code part of an invite link (`${publicUrl}/invite/<code>`). */
export const InviteCode = z
  .string()
  .trim()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Not an invite code');

export const InviteStatus = z.enum(['active', 'used_up', 'expired', 'revoked']);
export type InviteStatus = z.infer<typeof InviteStatus>;

/** An invite link as listed in the admin dashboard. The code itself is only returned once, when it is made. */
export const AdminInvite = z.object({
  id: Id,
  /** Who the link is for ("Mom", "The Smiths"), as the admin wrote it. */
  note: z.string().nullable(),
  planId: Id,
  planName: z.string(),
  /** How long the access lasts from the day someone joins; null = no end date. */
  accessDays: z.number().int().nullable(),
  maxUses: z.number().int(),
  uses: z.number().int(),
  expiresAt: IsoDateTime.nullable(),
  revokedAt: IsoDateTime.nullable(),
  status: InviteStatus,
  createdBy: z.object({ id: Id, email: z.string() }).nullable(),
  createdAt: IsoDateTime,
});
export type AdminInvite = z.infer<typeof AdminInvite>;

export const AdminInviteList = z.array(AdminInvite);
export type AdminInviteList = z.infer<typeof AdminInviteList>;

/** POST /admin/invites */
export const CreateInviteRequest = z.object({
  planId: Id,
  note: z.string().trim().max(120).nullable().default(null),
  /** How many accounts may join with the link (1 = a personal link). */
  maxUses: z.number().int().min(1).max(100).default(1),
  /** Days until the link stops working; null = never. */
  expiresInDays: z.number().int().min(1).max(365).nullable().default(14),
  /** Days of access from joining; null = no end date. */
  accessDays: z.number().int().min(1).max(3650).nullable().default(null),
});
export type CreateInviteRequest = z.infer<typeof CreateInviteRequest>;
export type CreateInviteInput = z.input<typeof CreateInviteRequest>;

/** POST /admin/invites → the invite plus its link. Shown once: the server keeps only a hash of the code. */
export const CreatedInvite = z.object({
  invite: AdminInvite,
  code: InviteCode,
  /** `${publicUrl}/invite/<code>` */
  url: z.string(),
});
export type CreatedInvite = z.infer<typeof CreatedInvite>;

/** GET /invites/{code} (public) — what the invite page shows before someone signs up or signs in. */
export const InvitePreview = z.object({
  serverName: z.string(),
  planName: z.string(),
  /** How long the access lasts from joining; null = no end date. */
  accessDays: z.number().int().nullable(),
  expiresAt: IsoDateTime.nullable(),
});
export type InvitePreview = z.infer<typeof InvitePreview>;

/** POST /invites/redeem — a signed-in account uses an invite link (replaces the access it has). */
export const RedeemInviteRequest = z.object({ code: InviteCode });
export type RedeemInviteRequest = z.infer<typeof RedeemInviteRequest>;
