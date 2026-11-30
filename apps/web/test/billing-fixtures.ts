import type { LegalInfo, Plan, SubscriptionSummary, SystemInfo } from '@viaucloudy/contracts';

// Fictional plans and subscriptions for storefront / account tests.

export const PLAN_IDS = {
  basic: '44444444-4444-4444-8444-444444444441',
  standard: '44444444-4444-4444-8444-444444444442',
  premium: '44444444-4444-4444-8444-444444444443',
  free: '44444444-4444-4444-8444-444444444444',
  premiumYear: '44444444-4444-4444-8444-444444444445',
  euro: '44444444-4444-4444-8444-444444444446',
} as const;

export function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: PLAN_IDS.standard,
    slug: 'standard',
    name: 'Standard',
    description: 'Full HD on two screens.',
    priceCents: 1399,
    currency: 'usd',
    interval: 'month',
    trialDays: 0,
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    features: ['Unlimited movies and TV shows'],
    isFeatured: false,
    libraryNames: null,
    ...overrides,
  };
}

export const basicPlan = () =>
  makePlan({ id: PLAN_IDS.basic, slug: 'basic', name: 'Basic', priceCents: 799, maxStreams: 1, maxProfiles: 2, maxQuality: '720p' });
export const standardPlan = () => makePlan({ isFeatured: true });
export const premiumPlan = () =>
  makePlan({
    id: PLAN_IDS.premium,
    slug: 'premium',
    name: 'Premium',
    priceCents: 1999,
    maxStreams: 4,
    maxQuality: '2160p',
    downloadsEnabled: true,
    maxDownloadDevices: 4,
  });
export const freePlan = () =>
  makePlan({ id: PLAN_IDS.free, slug: 'free', name: 'Free', priceCents: 0, maxStreams: 1, maxProfiles: 1, maxQuality: '480p' });
export const premiumYearPlan = () =>
  makePlan({
    id: PLAN_IDS.premiumYear,
    slug: 'premium-yearly',
    name: 'Premium',
    priceCents: 19990,
    interval: 'year',
    maxStreams: 4,
    maxQuality: '2160p',
  });

export const defaultPlans = () => [basicPlan(), standardPlan(), premiumPlan()];

export function makeSubscription(overrides: Partial<SubscriptionSummary> = {}): SubscriptionSummary {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    plan: standardPlan(),
    provider: 'stripe',
    status: 'active',
    currentPeriodEnd: '2026-12-24T12:00:00.000Z',
    cancelAtPeriodEnd: false,
    trialEnd: null,
    ...overrides,
  };
}

export const systemInfo = (overrides: Partial<SystemInfo> & { billingEnabled?: boolean } = {}): SystemInfo => {
  const { billingEnabled = false, ...rest } = overrides;
  return {
    name: 'Cloud Nine',
    version: '1.2.3',
    setupRequired: false,
    registrationOpen: true,
    billing: { enabled: billingEnabled, publishableKey: null, currency: 'usd' },
    metadata: { tmdb: false, tvdb: false },
    publicUrl: 'http://localhost:3000',
    activationUrl: 'http://localhost:3000/activate',
    ...rest,
  };
};

export const emptyLegal = (): LegalInfo => ({
  operatorName: null,
  contactEmail: null,
  terms: { markdown: null, url: null },
  privacy: { markdown: null, url: null },
});
