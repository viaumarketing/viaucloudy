import type { plans } from '../../db/schema';

type LevelSeed = Omit<typeof plans.$inferInsert, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * Access levels created on first start (when the plans table is empty), so the owner can invite people right
 * away. Owners edit or replace them in the dashboard. None is the default level: with sign-ups open, new
 * accounts wait for an admin until the owner picks one.
 */
export const DEFAULT_LEVELS: readonly LevelSeed[] = [
  {
    slug: 'family',
    name: 'Family',
    description: 'Everything, in the best quality, on up to four screens at once.',
    maxStreams: 4,
    maxProfiles: 5,
    maxQuality: '2160p',
    // No Vyntrix app offers offline downloads yet: the setting stays off until one does.
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    restrictLibraries: false,
    isActive: true,
    isDefault: false,
    sortOrder: 10,
  },
  {
    slug: 'friends',
    name: 'Friends',
    description: 'Everything in Full HD, on up to two screens at once.',
    maxStreams: 2,
    maxProfiles: 3,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    restrictLibraries: false,
    isActive: true,
    isDefault: false,
    sortOrder: 20,
  },
];
