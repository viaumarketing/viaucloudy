import type { InvitePreview, LegalInfo, Plan, SubscriptionSummary, SystemInfo } from '@vyntrix/contracts';

// Fictional access levels, access and server info for the viewer-side tests.

export const PLAN_IDS = {
  oneScreen: '44444444-4444-4444-8444-444444444441',
  friends: '44444444-4444-4444-8444-444444444442',
  family: '44444444-4444-4444-8444-444444444443',
} as const;

export function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: PLAN_IDS.friends,
    slug: 'friends',
    name: 'Friends',
    description: 'Full HD on two screens.',
    maxStreams: 2,
    maxProfiles: 3,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    libraryNames: null,
    ...overrides,
  };
}

export const friendsPlan = () => makePlan();
export const oneScreenPlan = () =>
  makePlan({ id: PLAN_IDS.oneScreen, slug: 'one-screen', name: 'One screen', maxStreams: 1, maxProfiles: 2, maxQuality: '720p' });
export const familyPlan = () =>
  makePlan({
    id: PLAN_IDS.family,
    slug: 'family',
    name: 'Family',
    maxStreams: 4,
    maxProfiles: 5,
    maxQuality: '2160p',
    downloadsEnabled: true,
    maxDownloadDevices: 4,
  });

export function makeSubscription(overrides: Partial<SubscriptionSummary> = {}): SubscriptionSummary {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    plan: friendsPlan(),
    provider: 'manual',
    status: 'active',
    currentPeriodEnd: null,
    ...overrides,
  };
}

export const makeInvitePreview = (overrides: Partial<InvitePreview> = {}): InvitePreview => ({
  serverName: 'Cloud Nine',
  planName: 'Friends',
  accessDays: null,
  expiresAt: '2026-12-31T12:00:00.000Z',
  ...overrides,
});

export const systemInfo = (overrides: Partial<SystemInfo> = {}): SystemInfo => ({
  name: 'Cloud Nine',
  version: '1.2.3',
  setupRequired: false,
  registrationOpen: true,
  metadata: { tmdb: false, tvdb: false },
  publicUrl: 'http://localhost:3000',
  activationUrl: 'http://localhost:3000/activate',
  ...overrides,
});

export const emptyLegal = (): LegalInfo => ({
  operatorName: null,
  contactEmail: null,
  terms: { markdown: null, url: null },
  privacy: { markdown: null, url: null },
});
