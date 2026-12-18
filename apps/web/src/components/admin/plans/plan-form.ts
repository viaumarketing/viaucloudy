import type { AdminPlan, CreatePlanInput, Quality, UpdatePlanInput } from '@vyntrix/contracts';

/** Access level editor fields, as typed (numbers stay strings until validated). */
export interface PlanFormValues {
  name: string;
  slug: string;
  description: string;
  maxStreams: string;
  maxProfiles: string;
  maxQuality: Quality;
  downloadsEnabled: boolean;
  maxDownloadDevices: string;
  restrictLibraries: boolean;
  libraryIds: string[];
  isActive: boolean;
  /** New accounts that sign up on their own get this level (at most one level; only an active one). */
  isDefault: boolean;
  sortOrder: string;
}

export type PlanFormErrors = Partial<Record<keyof PlanFormValues, string>>;

/** "Movies & More" → "movies-more" (the level's short id). */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function emptyPlanForm(sortOrder = 0): PlanFormValues {
  return {
    name: '',
    slug: '',
    description: '',
    maxStreams: '2',
    maxProfiles: '5',
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: '0',
    restrictLibraries: false,
    libraryIds: [],
    isActive: true,
    isDefault: false,
    sortOrder: String(sortOrder),
  };
}

export function planToForm(plan: AdminPlan): PlanFormValues {
  return {
    name: plan.name,
    slug: plan.slug,
    description: plan.description ?? '',
    maxStreams: String(plan.maxStreams),
    maxProfiles: String(plan.maxProfiles),
    maxQuality: plan.maxQuality,
    downloadsEnabled: plan.downloadsEnabled,
    maxDownloadDevices: String(plan.maxDownloadDevices),
    restrictLibraries: plan.restrictLibraries,
    libraryIds: [...plan.libraryIds],
    isActive: plan.isActive,
    isDefault: plan.isDefault,
    sortOrder: String(plan.sortOrder),
  };
}

const intIn = (text: string, min: number, max: number): number | null => {
  if (!/^-?\d+$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
};

/** Mirrors CreatePlanRequest / UpdatePlanRequest (packages/contracts access.ts). */
export function validatePlanForm(values: PlanFormValues): PlanFormErrors {
  const errors: PlanFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Give the level a name, for example “Family”.';
  else if (name.length > 60) errors.name = 'Use at most 60 characters.';
  const slug = values.slug.trim();
  if (!slug) errors.slug = 'Enter a short id, for example “family”.';
  else if (slug.length > 40 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    errors.slug = 'Use lowercase letters, digits and dashes (at most 40).';
  }
  if (values.description.trim().length > 1000) errors.description = 'Use at most 1,000 characters.';
  if (intIn(values.maxStreams, 1, 20) === null) errors.maxStreams = 'Use 1 to 20 screens.';
  if (intIn(values.maxProfiles, 1, 10) === null) errors.maxProfiles = 'Use 1 to 10 profiles.';
  if (values.downloadsEnabled && intIn(values.maxDownloadDevices, 1, 50) === null) {
    errors.maxDownloadDevices = 'Use 1 to 50 devices.';
  }
  if (values.restrictLibraries && values.libraryIds.length === 0) {
    errors.libraryIds = 'Choose at least one library, or include all libraries.';
  }
  if (values.isDefault && !values.isActive) errors.isDefault = 'Only an active level can be the default.';
  if (intIn(values.sortOrder, -100_000, 100_000) === null) errors.sortOrder = 'Use a whole number.';
  return errors;
}

/** Validated form → POST /admin/plans body. Call only when `validatePlanForm` found nothing. */
export function toCreatePlanInput(values: PlanFormValues): CreatePlanInput {
  return {
    slug: values.slug.trim(),
    name: values.name.trim(),
    description: values.description.trim() || null,
    maxStreams: Number(values.maxStreams),
    maxProfiles: Number(values.maxProfiles),
    maxQuality: values.maxQuality,
    downloadsEnabled: values.downloadsEnabled,
    maxDownloadDevices: values.downloadsEnabled ? Number(values.maxDownloadDevices) : 0,
    restrictLibraries: values.restrictLibraries,
    libraryIds: values.restrictLibraries ? values.libraryIds : [],
    isActive: values.isActive,
    isDefault: values.isActive && values.isDefault,
    sortOrder: Number(values.sortOrder),
  };
}

/** Only the fields that differ from the level (PATCH /admin/plans/{id}). */
export function toUpdatePlanInput(plan: AdminPlan, values: PlanFormValues): UpdatePlanInput {
  const next = toCreatePlanInput(values);
  const patch: Record<string, unknown> = {};
  const current: Record<string, unknown> = { ...plan, libraryIds: plan.restrictLibraries ? plan.libraryIds : [] };
  for (const [key, value] of Object.entries(next)) {
    const before = current[key];
    const same = Array.isArray(value) ? JSON.stringify(value) === JSON.stringify(before) : value === before;
    if (!same) patch[key] = value;
  }
  return patch as UpdatePlanInput;
}

/** "3 accounts", "1 account", "No accounts". */
export const formatAccountCount = (n: number): string =>
  n === 0 ? 'No accounts' : `${n.toLocaleString('en')} ${n === 1 ? 'account' : 'accounts'}`;

/** Levels in the order the owner chose (sort order, then name). */
export const sortPlans = <T extends Pick<AdminPlan, 'sortOrder' | 'name'>>(plans: readonly T[]): T[] =>
  [...plans].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

/** Levels that can be given to someone new (active ones), in the owner's order. */
export const activePlans = <T extends Pick<AdminPlan, 'isActive' | 'sortOrder' | 'name'>>(plans: readonly T[]): T[] =>
  sortPlans(plans.filter((p) => p.isActive));

/** The level a form starts with: the default level when it is active, else the first active one ('' for none). */
export function preferredPlanId(plans: readonly AdminPlan[]): string {
  const active = activePlans(plans);
  return (active.find((p) => p.isDefault) ?? active[0])?.id ?? '';
}
