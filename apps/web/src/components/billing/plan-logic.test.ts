import { describe, expect, it } from 'vitest';
import {
  basicPlan,
  freePlan,
  makePlan,
  makeSubscription,
  PLAN_IDS,
  premiumPlan,
  premiumYearPlan,
  standardPlan,
} from '../../../test/billing-fixtures';
import { checkoutDestination } from './checkout-result';
import {
  availableIntervals,
  cheapestPaidPlan,
  comparisonRows,
  defaultInterval,
  describePlanChange,
  isDowngrade,
  planAction,
  planActionLabel,
  planChangeBlock,
  plansForInterval,
  priceDifferenceLabel,
  signupHref,
  yearlySavingsPercent,
  type PlanActionContext,
} from './plan-logic';

const ctx = (overrides: Partial<PlanActionContext> = {}): PlanActionContext => ({
  signedIn: true,
  isRestrictedProfile: false,
  subscription: null,
  billingEnabled: true,
  ...overrides,
});

describe('planAction', () => {
  it('sends signed-out visitors to sign-up with the plan', () => {
    const action = planAction(premiumPlan(), ctx({ signedIn: false }));
    expect(action).toEqual({ kind: 'signup', href: '/signup?plan=premium' });
    expect(signupHref({ slug: 'movies-only' })).toBe('/signup?plan=movies-only');
  });

  it('never lets a restricted (kids or teen) profile change billing', () => {
    expect(planAction(premiumPlan(), ctx({ isRestrictedProfile: true })).kind).toBe('switch_profile');
    expect(planAction(freePlan(), ctx({ isRestrictedProfile: true, billingEnabled: false })).kind).toBe(
      'switch_profile',
    );
  });

  it('starts checkout without a subscription, or explains that payments are off', () => {
    expect(planAction(premiumPlan(), ctx()).kind).toBe('checkout');
    expect(planAction(premiumPlan(), ctx({ billingEnabled: false })).kind).toBe('payments_unavailable');
  });

  it('activates free plans without a payment provider', () => {
    expect(planAction(freePlan(), ctx({ billingEnabled: false })).kind).toBe('activate_free');
  });

  it('marks the plan the account has now', () => {
    const subscription = makeSubscription({ plan: premiumPlan() });
    expect(planAction(premiumPlan(), ctx({ subscription })).kind).toBe('current');
    expect(planActionLabel(premiumPlan(), { kind: 'current' })).toBe('Your current plan');
  });

  it('changes a live Stripe subscription to another paid plan in the same currency', () => {
    const subscription = makeSubscription();
    expect(planAction(premiumPlan(), ctx({ subscription })).kind).toBe('change');
    expect(planAction(premiumPlan(), ctx({ subscription, billingEnabled: false })).kind).toBe('payments_unavailable');
  });

  it('asks Stripe subscribers to cancel first for free plans or another currency', () => {
    const subscription = makeSubscription();
    expect(planAction(freePlan(), ctx({ subscription }))).toEqual({ kind: 'cancel_first', reason: 'free_plan' });
    const euro = makePlan({ id: PLAN_IDS.euro, slug: 'euro', currency: 'eur' });
    expect(planAction(euro, ctx({ subscription }))).toEqual({ kind: 'cancel_first', reason: 'currency' });
  });

  it('sends a Stripe subscription that is not live to the billing portal', () => {
    const subscription = makeSubscription({ status: 'unpaid' });
    expect(planAction(premiumPlan(), ctx({ subscription })).kind).toBe('manage_billing');
    // Even its own plan: it has to be repaired, not "current".
    expect(planAction(standardPlan(), ctx({ subscription })).kind).toBe('manage_billing');
  });

  it('does not offer a plan switch during a free trial or with an unpaid invoice (the API answers 409)', () => {
    const trial = makeSubscription({ status: 'trialing' });
    expect(planChangeBlock(trial)).toBe('trialing');
    expect(planAction(premiumPlan(), ctx({ subscription: trial }))).toEqual({ kind: 'after_trial' });
    expect(planActionLabel(premiumPlan(), { kind: 'after_trial' })).toBe('Available after your trial');
    // Cancelling is still the way to a free plan.
    expect(planAction(freePlan(), ctx({ subscription: trial }))).toEqual({ kind: 'cancel_first', reason: 'free_plan' });

    const pastDue = makeSubscription({ status: 'past_due' });
    expect(planChangeBlock(pastDue)).toBe('payment_due');
    expect(planAction(premiumPlan(), ctx({ subscription: pastDue })).kind).toBe('manage_billing');

    expect(planChangeBlock(makeSubscription())).toBeNull();
    expect(planChangeBlock(makeSubscription({ provider: 'manual', status: 'trialing' }))).toBeNull();
    expect(planChangeBlock(null)).toBeNull();
  });

  it('keeps complimentary plans with the operator, except moves to free plans', () => {
    const subscription = makeSubscription({ provider: 'manual', plan: premiumPlan(), currentPeriodEnd: null });
    expect(planAction(basicPlan(), ctx({ subscription })).kind).toBe('contact_operator');
    expect(planAction(freePlan(), ctx({ subscription })).kind).toBe('change');
  });

  it('upgrades a free plan through checkout', () => {
    const subscription = makeSubscription({ provider: 'free', plan: freePlan(), currentPeriodEnd: null });
    expect(planAction(premiumPlan(), ctx({ subscription })).kind).toBe('checkout');
    const otherFree = makePlan({ id: PLAN_IDS.euro, slug: 'free-2', priceCents: 0 });
    expect(planAction(otherFree, ctx({ subscription })).kind).toBe('change');
  });

  it('treats an ended subscription like none', () => {
    const subscription = makeSubscription({ provider: 'manual', status: 'canceled' });
    expect(planAction(standardPlan(), ctx({ subscription })).kind).toBe('checkout');
  });
});

describe('intervals', () => {
  const plans = [freePlan(), basicPlan(), premiumPlan(), premiumYearPlan()];

  it('lists the intervals of paid plans, monthly first', () => {
    expect(availableIntervals(plans)).toEqual(['month', 'year']);
    expect(availableIntervals([premiumYearPlan(), freePlan()])).toEqual(['year']);
  });

  it('starts on the featured plan’s interval', () => {
    expect(defaultInterval(plans)).toBe('month');
    expect(defaultInterval([basicPlan(), { ...premiumYearPlan(), isFeatured: true }])).toBe('year');
  });

  it('shows free plans in either view and everything when there is one interval', () => {
    expect(plansForInterval(plans, 'year').map((p) => p.slug)).toEqual(['free', 'premium-yearly']);
    expect(plansForInterval(plans, 'month').map((p) => p.slug)).toEqual(['free', 'basic', 'premium']);
    expect(plansForInterval([basicPlan(), premiumPlan()], 'year')).toHaveLength(2);
  });

  it('computes the yearly saving of plans sold both ways', () => {
    // 1999 × 12 = 23 988 vs 19 990 → 16.6 %
    expect(yearlySavingsPercent(plans)).toBe(16);
    expect(yearlySavingsPercent([basicPlan(), premiumPlan()])).toBeNull();
  });

  it('finds the cheapest paid plan per month', () => {
    expect(cheapestPaidPlan(plans)?.slug).toBe('basic');
    expect(cheapestPaidPlan([freePlan()])).toBeNull();
  });
});

describe('plan comparison', () => {
  it('builds one row per feature with a cell per plan', () => {
    const rows = comparisonRows([basicPlan(), premiumPlan()]);
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row.values]));
    expect(byKey.price).toEqual(['$7.99/month', '$19.99/month']);
    expect(byKey.screens).toEqual(['1', '4']);
    expect(byKey.quality).toEqual(['HD (720p)', '4K Ultra HD (2160p)']);
    // No app offers offline downloads yet, so the storefront does not compare them.
    expect(byKey.downloads).toBeUndefined();
    expect(byKey.libraries).toEqual(['The whole library', 'The whole library']);
    expect(byKey.trial).toBeUndefined();
  });

  it('adds the trial row when a plan has one', () => {
    const rows = comparisonRows([basicPlan(), { ...premiumPlan(), trialDays: 7 }]);
    expect(rows.find((r) => r.key === 'trial')?.values).toEqual([false, '7 days']);
  });
});

describe('describePlanChange', () => {
  it('lists the price and what differs, flagging downgrades', () => {
    const lines = describePlanChange(premiumPlan(), basicPlan());
    expect(lines.map((l) => l.key)).toEqual(['price', 'screens', 'quality', 'profiles']);
    expect(lines.find((l) => l.key === 'quality')).toMatchObject({ from: '4K Ultra HD (2160p)', to: 'HD (720p)', direction: 'down' });
    expect(isDowngrade(lines)).toBe(true);
    expect(isDowngrade(describePlanChange(basicPlan(), premiumPlan()))).toBe(false);
  });

  it('describes the monthly price difference', () => {
    expect(priceDifferenceLabel(basicPlan(), premiumPlan())).toBe('$12.00 more per month');
    expect(priceDifferenceLabel(premiumPlan(), basicPlan())).toBe('$12.00 less per month');
    expect(priceDifferenceLabel(basicPlan(), basicPlan())).toBeNull();
    expect(priceDifferenceLabel(basicPlan(), makePlan({ currency: 'eur' }))).toBeNull();
  });
});

describe('checkoutDestination', () => {
  it('continues to the profiles, keeping a streaming page as their next', () => {
    expect(checkoutDestination(null)).toBe('/profiles');
    expect(checkoutDestination('/title/abc')).toBe('/profiles?next=%2Ftitle%2Fabc');
  });

  it('returns to a non-streaming page directly', () => {
    expect(checkoutDestination('/activate?code=BCDF-GH23')).toBe('/activate?code=BCDF-GH23');
  });
});
