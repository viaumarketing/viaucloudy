import { formatDate } from '@vyntrix/app-core';
import type { AdminInvite, CreateInviteInput, InviteStatus } from '@vyntrix/contracts';
import type { StatusStyle } from '../format';

/** "New invite link" fields, as typed (numbers stay strings until validated). */
export interface InviteFormValues {
  planId: string;
  /** Who the link is for ("Mom", "The Smiths"); only staff see it. */
  note: string;
  maxUses: string;
  expiresInDays: string;
  neverExpires: boolean;
  accessDays: string;
  /** Access without an end date (the default). */
  noEndDate: boolean;
}

export type InviteFormErrors = Partial<Record<keyof InviteFormValues, string>>;

export function emptyInviteForm(planId = ''): InviteFormValues {
  return {
    planId,
    note: '',
    maxUses: '1',
    expiresInDays: '14',
    neverExpires: false,
    accessDays: '30',
    noEndDate: true,
  };
}

const intIn = (text: string, min: number, max: number): number | null => {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
};

/** Mirrors CreateInviteRequest (packages/contracts access.ts). */
export function validateInviteForm(values: InviteFormValues): InviteFormErrors {
  const errors: InviteFormErrors = {};
  if (!values.planId) errors.planId = 'Choose an access level.';
  if (values.note.trim().length > 120) errors.note = 'Use at most 120 characters.';
  if (intIn(values.maxUses, 1, 100) === null) errors.maxUses = 'Use 1 to 100 people.';
  if (!values.neverExpires && intIn(values.expiresInDays, 1, 365) === null) errors.expiresInDays = 'Use 1 to 365 days.';
  if (!values.noEndDate && intIn(values.accessDays, 1, 3650) === null) errors.accessDays = 'Use 1 to 3,650 days.';
  return errors;
}

/** Validated form → POST /admin/invites body. Call only when `validateInviteForm` found nothing. */
export function toCreateInviteInput(values: InviteFormValues): CreateInviteInput {
  return {
    planId: values.planId,
    note: values.note.trim() || null,
    maxUses: Number(values.maxUses),
    expiresInDays: values.neverExpires ? null : Number(values.expiresInDays),
    accessDays: values.noEndDate ? null : Number(values.accessDays),
  };
}

const INVITE_STATUS: Record<InviteStatus, StatusStyle> = {
  active: { label: 'Active', variant: 'success' },
  used_up: { label: 'Used up', variant: 'info' },
  expired: { label: 'Expired', variant: 'warning' },
  revoked: { label: 'Revoked', variant: 'danger' },
};

export const inviteStatusStyle = (status: InviteStatus): StatusStyle =>
  INVITE_STATUS[status] ?? { label: status, variant: 'neutral' };

/** "1 of 5" */
export const formatInviteUses = (invite: Pick<AdminInvite, 'uses' | 'maxUses'>): string =>
  `${invite.uses.toLocaleString('en')} of ${invite.maxUses.toLocaleString('en')}`;

/** How long access from an invite lasts: "30 days", "1 day", "No end date". */
export const formatAccessDays = (days: number | null): string =>
  days === null ? 'No end date' : `${days.toLocaleString('en')} ${days === 1 ? 'day' : 'days'}`;

/** When the link stops working: "Dec 20, 2026" or "Never". */
export const formatInviteExpiry = (invite: Pick<AdminInvite, 'expiresAt'>): string =>
  invite.expiresAt ? formatDate(invite.expiresAt) : 'Never';

/** "Mom", or the level when the admin left no note. */
export const inviteName = (invite: Pick<AdminInvite, 'note' | 'planName'>): string =>
  invite.note?.trim() || `${invite.planName} invite`;
