import { formatMoney, formatMonthlyEquivalent, formatPrice, formatQuality } from '@viaucloudy/app-core';
import {
  ENTITLED_STATUSES,
  QUALITY_ORDER,
  type BillingInterval,
  type Plan,
  type SubscriptionSummary,
} from '@viaucloudy/contracts';
import { routes, withParams } from '@/lib/routes';

/**
 * Plan selection rules for the storefront (pricing page, account "change plan"). Pure functions mirroring the
 * billing API (docs/API.md → billing): checkout is for accounts without a live paid or complimentary
 * subscription, change-plan moves Stripe subscriptions between paid plans (same currency) and free /
 * complimentary ones between free plans; restricted profiles (kids, or below 18+) cannot make billing changes at
 * all.
 */

export const isFreePlan = (plan: Pick<Plan, 'priceCents'>): boolean => plan.priceCents <= 0;

export const isEntitledStatus = (status: SubscriptionSummary['status']): boolean =>
  ENTITLED_STATUSES.includes(status);

/** The subscription when it currently grants access (trialing, active, past due), else null. */
export const liveSubscription = (
  subscription: SubscriptionSummary | null | undefined,
): SubscriptionSummary | null => (subscription && isEntitledStatus(subscription.status) ? subscription : null);

/**
 * Why a Stripe subscription cannot switch plans right now (`POST /billing/change-plan` answers 409): a free trial is
 * a trial of the plan it started on (`trialing`), and a past-due one has an unpaid invoice that must be settled
 * first (`payment_due`). Null when it can — and for free / complimentary subscriptions, which have no such rule.
 */
export function planChangeBlock(
  subscription: SubscriptionSummary | null | undefined,
): 'trialing' | 'payment_due' | null {
  if (!subscription || subscription.provider !== 'stripe') return null;
  if (subscription.status === 'trialing') return 'trialing';
  if (subscription.status !== 'active') return 'payment_due';
  return null;
}

/** The paid plan with the lowest monthly cost ("plans from $7.99/mo"), or null when every plan is free. */
export function cheapestPaidPlan(plans: readonly Plan[]): Plan | null {
  const perMonth = (p: Plan) => (p.interval === 'year' ? p.priceCents / 12 : p.priceCents);
  let best: Plan | null = null;
  for (const plan of plans) {
    if (isFreePlan(plan)) continue;
    if (!best || perMonth(plan) < perMonth(best)) best = plan;
  }
  return best;
}

const INTERVAL_ORDER: readonly BillingInterval[] = ['month', 'year'];

/** Billing intervals offered by paid plans, monthly first (free plans have no meaningful interval). */
export function availableIntervals(plans: readonly Plan[]): BillingInterval[] {
  const found = new Set(plans.filter((p) => !isFreePlan(p)).map((p) => p.interval));
  return INTERVAL_ORDER.filter((interval) => found.has(interval));
}

/** The interval toggle starts on the featured plan's interval, else monthly when offered. */
export function defaultInterval(plans: readonly Plan[]): BillingInterval {
  const intervals = availableIntervals(plans);
  const featured = plans.find((p) => p.isFeatured && !isFreePlan(p));
  if (featured && intervals.includes(featured.interval)) return featured.interval;
  return intervals[0] ?? 'month';
}

/**
 * Plans shown for the selected interval: all of them when only one interval exists; otherwise the paid plans of
 * that interval plus every free plan (free is free in either view).
 */
export function plansForInterval(plans: readonly Plan[], interval: BillingInterval): Plan[] {
  if (availableIntervals(plans).length < 2) return [...plans];
  return plans.filter((p) => isFreePlan(p) || p.interval === interval);
}

/**
 * "Save up to 17%": the best yearly discount among plans offered both monthly and yearly (matched by name, in the
 * same currency). Null when nothing can be compared or yearly is not cheaper.
 */
export function yearlySavingsPercent(plans: readonly Plan[]): number | null {
  let best = 0;
  for (const yearly of plans) {
    if (yearly.interval !== 'year' || isFreePlan(yearly)) continue;
    const monthly = plans.find(
      (p) =>
        p.interval === 'month' &&
        !isFreePlan(p) &&
        p.currency === yearly.currency &&
        p.name.trim().toLowerCase() === yearly.name.trim().toLowerCase(),
    );
    if (!monthly) continue;
    const saving = 1 - yearly.priceCents / (monthly.priceCents * 12);
    if (saving > best) best = saving;
  }
  const percent = Math.floor(best * 100);
  return percent >= 1 ? percent : null;
}

// ---- what "Choose plan" does ----------------------------------------------------------------------------------

export interface PlanActionContext {
  signedIn: boolean;
  /** A kids profile or one below 18+ is selected (`SessionView.isRestrictedProfile`). */
  isRestrictedProfile: boolean;
  /** The account's current subscription (`GET /billing/subscription`), null when it has none. */
  subscription: SubscriptionSummary | null | undefined;
  /** `GET /system/info → billing.enabled`: Stripe is configured, paid plans can be bought online. */
  billingEnabled: boolean;
}

export type PlanAction =
  /** Signed out: create an account first, then continue to checkout for this plan. */
  | { kind: 'signup'; href: string }
  /** Restricted profiles (kids, or below 18+) cannot make billing changes (the API answers 403). */
  | { kind: 'switch_profile' }
  /** A free trial keeps the plan it started on: switching opens up once the trial has ended (409 before). */
  | { kind: 'after_trial' }
  /** The plan the account has now. */
  | { kind: 'current' }
  /** Stripe Checkout for a paid plan. */
  | { kind: 'checkout' }
  /** Free plans activate at once, without a payment provider. */
  | { kind: 'activate_free' }
  /** A paid plan needs checkout, but online payments are not set up on this server. */
  | { kind: 'payments_unavailable' }
  /** `POST /billing/change-plan` (Stripe proration, or a swap between free plans). */
  | { kind: 'change' }
  /** The Stripe subscription needs attention (incomplete, unpaid, paused): fix it in the billing portal. */
  | { kind: 'manage_billing' }
  /** Moving a paid subscription to a free plan / another currency: cancel the current one first. */
  | { kind: 'cancel_first'; reason: 'free_plan' | 'currency' }
  /** A complimentary plan from the operator: only they can move it to a paid plan. */
  | { kind: 'contact_operator' };

export const signupHref = (plan: Pick<Plan, 'slug'>) => withParams(routes.signup, { plan: plan.slug });

export function planAction(plan: Plan, ctx: PlanActionContext): PlanAction {
  if (!ctx.signedIn) return { kind: 'signup', href: signupHref(plan) };
  if (ctx.isRestrictedProfile) return { kind: 'switch_profile' };

  const sub = ctx.subscription ?? null;
  const live = liveSubscription(sub);
  if (live && live.plan.id === plan.id) return { kind: 'current' };

  if (sub?.provider === 'stripe') {
    // Any Stripe subscription blocks checkout (even an unpaid one): it is changed or repaired, not re-bought.
    if (!live) return { kind: 'manage_billing' };
    if (isFreePlan(plan)) return { kind: 'cancel_first', reason: 'free_plan' };
    if (plan.currency.toLowerCase() !== live.plan.currency.toLowerCase()) {
      return { kind: 'cancel_first', reason: 'currency' };
    }
    // Trials and past-due subscriptions cannot switch (the API answers 409): wait for the trial to end, or settle
    // the unpaid invoice in the billing portal first.
    const block = planChangeBlock(live);
    if (block === 'trialing') return { kind: 'after_trial' };
    if (block === 'payment_due') return { kind: 'manage_billing' };
    return ctx.billingEnabled ? { kind: 'change' } : { kind: 'payments_unavailable' };
  }

  if (live?.provider === 'manual') {
    return isFreePlan(plan) ? { kind: 'change' } : { kind: 'contact_operator' };
  }

  if (live?.provider === 'free' && isFreePlan(plan)) return { kind: 'change' };

  // No subscription, or a free plan upgrading to a paid one (the free plan ends when the paid one starts).
  if (isFreePlan(plan)) return { kind: 'activate_free' };
  return ctx.billingEnabled ? { kind: 'checkout' } : { kind: 'payments_unavailable' };
}

/** Label of a plan card's main button. */
export function planActionLabel(plan: Plan, action: PlanAction): string {
  switch (action.kind) {
    case 'signup':
      return isFreePlan(plan) ? 'Start for free' : `Choose ${plan.name}`;
    case 'switch_profile':
      return 'Switch profile to choose';
    case 'after_trial':
      return 'Available after your trial';
    case 'current':
      return 'Your current plan';
    case 'activate_free':
      return 'Start for free';
    case 'change':
    case 'cancel_first':
      return `Switch to ${plan.name}`;
    case 'manage_billing':
      return 'Update payment details';
    case 'contact_operator':
      return `Ask for ${plan.name}`;
    case 'checkout':
    case 'payments_unavailable':
      return `Choose ${plan.name}`;
  }
}

// ---- describing plans -----------------------------------------------------------------------------------------

export const screensLabel = (n: number) => `${n} ${n === 1 ? 'screen' : 'screens'} at a time`;
export const profilesLabel = (n: number) => `${n} ${n === 1 ? 'profile' : 'profiles'}`;

// Plans' download setting is not described to customers: no ViauCloudy app offers offline downloads yet, so the
// storefront, the account page and the plan-change summary leave it out (it stays editable in the admin dashboard).

export const librariesLabel = (plan: Pick<Plan, 'libraryNames'>): string =>
  plan.libraryNames === null
    ? 'The whole library'
    : plan.libraryNames.length
      ? plan.libraryNames.join(', ')
      : 'Selected libraries';

export const trialLabel = (plan: Pick<Plan, 'trialDays' | 'priceCents'>): string | null =>
  plan.trialDays > 0 && !isFreePlan(plan) ? `${plan.trialDays}-day free trial` : null;

/** "$9.99/month" (long interval) for prices in sentences and tables. */
export const priceLabel = (plan: Plan) => formatPrice(plan, { intervalStyle: 'long' });

/** Yearly plans also show what they cost per month ("$8.33/mo"). */
export const monthlyEquivalentLabel = (plan: Plan) => formatMonthlyEquivalent(plan);

export interface ComparisonRow {
  key: string;
  label: string;
  /** One cell per plan: text, or a boolean rendered as a check / dash. */
  values: Array<string | boolean>;
}

/** Feature comparison table rows (one column per plan, in the given order). */
export function comparisonRows(plans: readonly Plan[]): ComparisonRow[] {
  const rows: ComparisonRow[] = [
    { key: 'price', label: 'Price', values: plans.map(priceLabel) },
    { key: 'screens', label: 'Screens at the same time', values: plans.map((p) => String(p.maxStreams)) },
    { key: 'profiles', label: 'Profiles', values: plans.map((p) => String(p.maxProfiles)) },
    {
      key: 'quality',
      label: 'Best video quality',
      values: plans.map((p) => formatQuality(p.maxQuality, 'long')),
    },
    { key: 'libraries', label: 'Libraries', values: plans.map(librariesLabel) },
    { key: 'devices', label: 'TV, computer, phone and tablet', values: plans.map(() => true) },
    { key: 'kids', label: 'Kids profiles and profile locks', values: plans.map(() => true) },
  ];
  if (plans.some((p) => trialLabel(p))) {
    rows.push({
      key: 'trial',
      label: 'Free trial for new members',
      values: plans.map((p) => (p.trialDays > 0 && !isFreePlan(p) ? `${p.trialDays} days` : false)),
    });
  }
  return rows;
}

// ---- what a plan change changes -------------------------------------------------------------------------------

export type ChangeDirection = 'up' | 'down' | 'same';

export interface PlanChangeLine {
  key: string;
  label: string;
  from: string;
  to: string;
  direction: ChangeDirection;
}

const compare = (a: number, b: number): ChangeDirection => (b > a ? 'up' : b < a ? 'down' : 'same');

/** The differences between the current plan and the one switched to (price always listed). */
export function describePlanChange(from: Plan, to: Plan): PlanChangeLine[] {
  const monthly = (p: Plan) => (p.interval === 'year' ? p.priceCents / 12 : p.priceCents);
  const lines: PlanChangeLine[] = [
    {
      key: 'price',
      label: 'Price',
      from: priceLabel(from),
      to: priceLabel(to),
      // A higher price is not an "upgrade" to show in green: price lines are neutral.
      direction: compare(monthly(from), monthly(to)),
    },
    {
      key: 'screens',
      label: 'Screens at a time',
      from: String(from.maxStreams),
      to: String(to.maxStreams),
      direction: compare(from.maxStreams, to.maxStreams),
    },
    {
      key: 'quality',
      label: 'Video quality',
      from: formatQuality(from.maxQuality, 'long'),
      to: formatQuality(to.maxQuality, 'long'),
      direction: compare(QUALITY_ORDER.indexOf(from.maxQuality), QUALITY_ORDER.indexOf(to.maxQuality)),
    },
    {
      key: 'profiles',
      label: 'Profiles',
      from: String(from.maxProfiles),
      to: String(to.maxProfiles),
      direction: compare(from.maxProfiles, to.maxProfiles),
    },
    {
      key: 'libraries',
      label: 'Libraries',
      from: librariesLabel(from),
      to: librariesLabel(to),
      direction:
        librariesLabel(from) === librariesLabel(to)
          ? 'same'
          : to.libraryNames === null
            ? 'up'
            : from.libraryNames === null
              ? 'down'
              : compare(from.libraryNames.length, to.libraryNames.length),
    },
  ];
  return lines.filter((line) => line.key === 'price' || line.from !== line.to);
}

/** Fewer screens / profiles than in use, lower quality …: the change takes something away. */
export const isDowngrade = (lines: readonly PlanChangeLine[]): boolean =>
  lines.some((line) => line.key !== 'price' && line.direction === 'down');

/** "$4.00 more per month" / "$2.00 less per month" between two plans of the same currency, or null. */
export function priceDifferenceLabel(from: Plan, to: Plan): string | null {
  if (from.currency.toLowerCase() !== to.currency.toLowerCase()) return null;
  const perMonth = (p: Plan) => Math.round(p.interval === 'year' ? p.priceCents / 12 : p.priceCents);
  const diff = perMonth(to) - perMonth(from);
  if (diff === 0) return null;
  return `${formatMoney(Math.abs(diff), to.currency)} ${diff > 0 ? 'more' : 'less'} per month`;
}
