import type { AdminPlan, BillingInterval, CreatePlanInput, Quality, UpdatePlanInput } from '@viaucloudy/contracts';

/** Plan editor fields, as typed (numbers stay strings until validated). */
export interface PlanFormValues {
  name: string;
  slug: string;
  description: string;
  price: string;
  currency: string;
  interval: BillingInterval;
  trialDays: string;
  maxStreams: string;
  maxProfiles: string;
  maxQuality: Quality;
  downloadsEnabled: boolean;
  maxDownloadDevices: string;
  restrictLibraries: boolean;
  libraryIds: string[];
  /** One feature per line. */
  features: string;
  isFeatured: boolean;
  isActive: boolean;
  sortOrder: string;
}

export type PlanFormErrors = Partial<Record<keyof PlanFormValues, string>>;

/** Digits after the decimal point of a currency (USD 2, JPY 0, BHD 3). */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: currency.toUpperCase() }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** "7.99" / "7,99" / "8" → minor units (799 / 799 / 800); null when it is not a valid amount. */
export function parsePrice(text: string, currency: string): number | null {
  const value = text.trim().replace(/\s/g, '').replace(',', '.');
  const digits = currencyDigits(currency);
  const pattern = digits === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${digits}})?$`);
  if (!pattern.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0') || 0);
}

/** Minor units → the editable amount ("7.99"; "1200" for zero-decimal currencies). */
export function formatPriceInput(cents: number, currency: string): string {
  const digits = currencyDigits(currency);
  if (digits === 0) return String(cents);
  return (cents / 10 ** digits).toFixed(digits);
}

/** "Movies & More" → "movies-more" (the URL-safe plan id). */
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

export const parseFeatures = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export function emptyPlanForm(currency = 'usd', sortOrder = 0): PlanFormValues {
  return {
    name: '',
    slug: '',
    description: '',
    price: '',
    currency,
    interval: 'month',
    trialDays: '0',
    maxStreams: '2',
    maxProfiles: '5',
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: '0',
    restrictLibraries: false,
    libraryIds: [],
    features: '',
    isFeatured: false,
    isActive: true,
    sortOrder: String(sortOrder),
  };
}

export function planToForm(plan: AdminPlan): PlanFormValues {
  return {
    name: plan.name,
    slug: plan.slug,
    description: plan.description ?? '',
    price: formatPriceInput(plan.priceCents, plan.currency),
    currency: plan.currency,
    interval: plan.interval,
    trialDays: String(plan.trialDays),
    maxStreams: String(plan.maxStreams),
    maxProfiles: String(plan.maxProfiles),
    maxQuality: plan.maxQuality,
    downloadsEnabled: plan.downloadsEnabled,
    maxDownloadDevices: String(plan.maxDownloadDevices),
    restrictLibraries: plan.restrictLibraries,
    libraryIds: [...plan.libraryIds],
    features: plan.features.join('\n'),
    isFeatured: plan.isFeatured,
    isActive: plan.isActive,
    sortOrder: String(plan.sortOrder),
  };
}

const intIn = (text: string, min: number, max: number): number | null => {
  if (!/^-?\d+$/.test(text.trim())) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
};

/** Mirrors CreatePlanRequest / UpdatePlanRequest (packages/contracts billing.ts). */
export function validatePlanForm(values: PlanFormValues): PlanFormErrors {
  const errors: PlanFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Give the plan a name, for example “Standard”.';
  else if (name.length > 60) errors.name = 'Use at most 60 characters.';
  const slug = values.slug.trim();
  if (!slug) errors.slug = 'Enter a plan id, for example “standard”.';
  else if (slug.length > 40 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    errors.slug = 'Use lowercase letters, digits and dashes (at most 40).';
  }
  if (values.description.trim().length > 1000) errors.description = 'Use at most 1,000 characters.';
  const currency = values.currency.trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) errors.currency = 'Use a 3-letter currency code such as usd or eur.';
  const price = parsePrice(values.price, /^[a-z]{3}$/.test(currency) ? currency : 'usd');
  if (price === null) {
    errors.price = values.price.trim() ? 'Enter an amount such as 9.99 (0 for a free plan).' : 'Enter a price (0 for a free plan).';
  } else if (price > 10_000_000) errors.price = 'That price is too high.';
  if (intIn(values.trialDays, 0, 730) === null) errors.trialDays = 'Use 0 to 730 days.';
  if (intIn(values.maxStreams, 1, 20) === null) errors.maxStreams = 'Use 1 to 20 screens.';
  if (intIn(values.maxProfiles, 1, 10) === null) errors.maxProfiles = 'Use 1 to 10 profiles.';
  if (values.downloadsEnabled && intIn(values.maxDownloadDevices, 1, 50) === null) {
    errors.maxDownloadDevices = 'Use 1 to 50 devices.';
  }
  if (values.restrictLibraries && values.libraryIds.length === 0) {
    errors.libraryIds = 'Choose at least one library, or include all libraries.';
  }
  const features = parseFeatures(values.features);
  if (features.length > 20) errors.features = 'Use at most 20 features.';
  else if (features.some((f) => f.length > 160)) errors.features = 'Each feature can have at most 160 characters.';
  if (intIn(values.sortOrder, -100_000, 100_000) === null) errors.sortOrder = 'Use a whole number.';
  return errors;
}

/** Validated form → POST /admin/plans body. Call only when `validatePlanForm` found nothing. */
export function toCreatePlanInput(values: PlanFormValues): CreatePlanInput {
  const currency = values.currency.trim().toLowerCase();
  return {
    slug: values.slug.trim(),
    name: values.name.trim(),
    description: values.description.trim() || null,
    priceCents: parsePrice(values.price, currency) ?? 0,
    currency,
    interval: values.interval,
    trialDays: Number(values.trialDays),
    maxStreams: Number(values.maxStreams),
    maxProfiles: Number(values.maxProfiles),
    maxQuality: values.maxQuality,
    downloadsEnabled: values.downloadsEnabled,
    maxDownloadDevices: values.downloadsEnabled ? Number(values.maxDownloadDevices) : 0,
    restrictLibraries: values.restrictLibraries,
    libraryIds: values.restrictLibraries ? values.libraryIds : [],
    features: parseFeatures(values.features),
    isActive: values.isActive,
    isFeatured: values.isFeatured,
    sortOrder: Number(values.sortOrder),
  };
}

/** Only the fields that differ from the plan (PATCH /admin/plans/{id}). */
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

/** A price, currency or interval change creates a new Stripe Price (existing subscribers keep the old one). */
export const changesStripePrice = (patch: UpdatePlanInput): boolean =>
  patch.priceCents !== undefined || patch.currency !== undefined || patch.interval !== undefined;
