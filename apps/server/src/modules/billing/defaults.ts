import type { plans } from '../../db/schema';

type PlanSeed = Omit<typeof plans.$inferInsert, 'id' | 'currency' | 'createdAt' | 'updatedAt'>;

/**
 * Packages created on first start (when the plans table is empty) so a fresh install has a working pricing
 * page. Prices use the configured `billing.currency`; admins edit or replace them in the dashboard.
 */
export const DEFAULT_PLANS: readonly PlanSeed[] = [
  {
    slug: 'basic',
    name: 'Basic',
    description: 'Everything in the library on one screen at a time, in HD.',
    priceCents: 799,
    interval: 'month',
    trialDays: 0,
    maxStreams: 1,
    maxProfiles: 2,
    maxQuality: '720p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    restrictLibraries: false,
    features: [
      'Unlimited movies and TV shows',
      'Watch on 1 screen at a time',
      'HD (720p) streaming',
      '2 profiles',
      'Phone, tablet, computer and TV apps',
      'Cancel anytime',
    ],
    isActive: true,
    isFeatured: false,
    sortOrder: 10,
  },
  {
    slug: 'standard',
    name: 'Standard',
    description: 'Full HD on two screens at once — perfect for couples and small households.',
    priceCents: 1399,
    interval: 'month',
    trialDays: 0,
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    restrictLibraries: false,
    features: [
      'Unlimited movies and TV shows',
      'Watch on 2 screens at a time',
      'Full HD (1080p) streaming',
      '5 profiles, including Kids profiles',
      'Phone, tablet, computer and TV apps',
      'Cancel anytime',
    ],
    isActive: true,
    isFeatured: true,
    sortOrder: 20,
  },
  {
    slug: 'premium',
    name: 'Premium',
    description: 'Our best picture: 4K Ultra HD on four screens at once, for the whole household.',
    priceCents: 1999,
    interval: 'month',
    trialDays: 0,
    maxStreams: 4,
    maxProfiles: 5,
    maxQuality: '2160p',
    // No ViauCloudy app offers offline downloads yet: the setting stays off until one does.
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    restrictLibraries: false,
    features: [
      'Unlimited movies and TV shows',
      'Watch on 4 screens at a time',
      '4K Ultra HD (2160p) + HDR where available',
      '5 profiles, including Kids profiles',
      'Phone, tablet, computer and TV apps',
      'Cancel anytime',
    ],
    isActive: true,
    isFeatured: false,
    sortOrder: 30,
  },
];
