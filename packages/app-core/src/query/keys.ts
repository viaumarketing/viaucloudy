import type {
  AdminAuditListOptions,
  AdminTitleListOptions,
  AdminUserListOptions,
  BrowseOptions,
  MediaFileListOptions,
} from '../lib/apiTypes';
import type { AdminCollectionKind, CatalogType, MatchCandidatesQuery } from '@viaucloudy/contracts';

/**
 * Query keys for every cached API resource. Four scopes, each a key prefix that can be invalidated or removed
 * as a whole:
 *
 *   ['vc', 'public', …]               no auth (system info, plans, avatars) — survives sign-out
 *   ['vc', 'account', …]              the signed-in account (profiles, devices, subscription …)
 *   ['vc', 'profile', profileId, …]   catalog data as seen by one profile (maturity + plan filtered)
 *   ['vc', 'admin', …]                admin dashboard
 *
 * Profile-scoped keys always contain the active profile id, so two profiles never share cached rows.
 */
const ROOT = 'vc';

/** Removes `undefined` so `{ a: undefined }` and `{}` hash to the same key. */
function compact<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ) as Partial<T>;
}

type Filters<T> = Omit<T, 'cursor' | 'signal'>;

const publicKeys = {
  all: [ROOT, 'public'] as const,
  systemInfo: () => [ROOT, 'public', 'system-info'] as const,
  legal: () => [ROOT, 'public', 'legal'] as const,
  health: () => [ROOT, 'public', 'health'] as const,
  plans: () => [ROOT, 'public', 'plans'] as const,
  avatars: () => [ROOT, 'public', 'avatars'] as const,
};

const accountKeys = {
  all: [ROOT, 'account'] as const,
  profiles: () => [ROOT, 'account', 'profiles'] as const,
  devices: () => [ROOT, 'account', 'devices'] as const,
  subscription: () => [ROOT, 'account', 'subscription'] as const,
  invoicesAll: () => [ROOT, 'account', 'invoices'] as const,
  invoices: (limit?: number) => [ROOT, 'account', 'invoices', compact({ limit })] as const,
  deviceCode: (userCode: string) => [ROOT, 'account', 'device-code', userCode.trim().toUpperCase()] as const,
};

const profileKeys = {
  /** Every profile's catalog caches. */
  all: [ROOT, 'profile'] as const,
  scope: (profileId: string) => [ROOT, 'profile', profileId] as const,
  homeAll: (profileId: string) => [ROOT, 'profile', profileId, 'home'] as const,
  home: (profileId: string, type: CatalogType = 'all') => [ROOT, 'profile', profileId, 'home', type] as const,
  rows: (profileId: string) => [ROOT, 'profile', profileId, 'row'] as const,
  row: (profileId: string, rowId: string, limit?: number) =>
    [ROOT, 'profile', profileId, 'row', rowId, compact({ limit })] as const,
  newAndPopular: (profileId: string) => [ROOT, 'profile', profileId, 'new-and-popular'] as const,
  browseAll: (profileId: string) => [ROOT, 'profile', profileId, 'browse'] as const,
  browse: (profileId: string, filters: Filters<BrowseOptions> = {}) =>
    [
      ROOT,
      'profile',
      profileId,
      'browse',
      compact({ ...filters, type: filters.type ?? 'all', sort: filters.sort ?? 'added' }),
    ] as const,
  genres: (profileId: string, type: CatalogType = 'all') =>
    [ROOT, 'profile', profileId, 'genres', type] as const,
  /** Prefix of the title detail and everything nested under it (seasons, similar, next episode). */
  title: (profileId: string, titleId: string) => [ROOT, 'profile', profileId, 'title', titleId] as const,
  titleDetail: (profileId: string, titleId: string) =>
    [ROOT, 'profile', profileId, 'title', titleId, 'detail'] as const,
  seasons: (profileId: string, titleId: string) =>
    [ROOT, 'profile', profileId, 'title', titleId, 'season'] as const,
  season: (profileId: string, titleId: string, seasonNumber: number) =>
    [ROOT, 'profile', profileId, 'title', titleId, 'season', seasonNumber] as const,
  similar: (profileId: string, titleId: string, limit?: number) =>
    [ROOT, 'profile', profileId, 'title', titleId, 'similar', compact({ limit })] as const,
  next: (profileId: string, titleId: string, episodeId?: string | null) =>
    [ROOT, 'profile', profileId, 'title', titleId, 'next', episodeId ?? null] as const,
  searchAll: (profileId: string) => [ROOT, 'profile', profileId, 'search'] as const,
  search: (profileId: string, q: string, limit?: number) =>
    [ROOT, 'profile', profileId, 'search', q.trim(), compact({ limit })] as const,
  person: (profileId: string, personId: string) => [ROOT, 'profile', profileId, 'person', personId] as const,
  myListAll: (profileId: string) => [ROOT, 'profile', profileId, 'my-list'] as const,
  myList: (profileId: string, limit?: number) =>
    [ROOT, 'profile', profileId, 'my-list', compact({ limit })] as const,
  historyAll: (profileId: string) => [ROOT, 'profile', profileId, 'history'] as const,
  history: (profileId: string, limit?: number) =>
    [ROOT, 'profile', profileId, 'history', compact({ limit })] as const,
};

const adminKeys = {
  all: [ROOT, 'admin'] as const,
  stats: () => [ROOT, 'admin', 'stats'] as const,
  usersAll: () => [ROOT, 'admin', 'users'] as const,
  users: (filters: Filters<AdminUserListOptions> = {}) =>
    [ROOT, 'admin', 'users', 'list', compact(filters)] as const,
  user: (userId: string) => [ROOT, 'admin', 'users', 'detail', userId] as const,
  plans: () => [ROOT, 'admin', 'plans'] as const,
  titlesAll: () => [ROOT, 'admin', 'titles'] as const,
  titles: (filters: Filters<AdminTitleListOptions> = {}) =>
    [ROOT, 'admin', 'titles', 'list', compact(filters)] as const,
  /** Prefix of a title's admin detail and its match candidates. */
  title: (titleId: string) => [ROOT, 'admin', 'titles', 'detail', titleId] as const,
  matchCandidatesAll: (titleId: string) =>
    [ROOT, 'admin', 'titles', 'detail', titleId, 'match-candidates'] as const,
  matchCandidates: (titleId: string, query: MatchCandidatesQuery = {}) =>
    [ROOT, 'admin', 'titles', 'detail', titleId, 'match-candidates', compact(query)] as const,
  collectionsAll: () => [ROOT, 'admin', 'collections'] as const,
  collections: (kind?: AdminCollectionKind) => [ROOT, 'admin', 'collections', 'list', kind ?? 'all'] as const,
  collection: (collectionId: string) => [ROOT, 'admin', 'collections', 'detail', collectionId] as const,
  settings: () => [ROOT, 'admin', 'settings'] as const,
  sessions: () => [ROOT, 'admin', 'sessions'] as const,
  auditAll: () => [ROOT, 'admin', 'audit'] as const,
  audit: (filters: Filters<AdminAuditListOptions> = {}) =>
    [ROOT, 'admin', 'audit', compact(filters)] as const,
  jobs: () => [ROOT, 'admin', 'jobs'] as const,
  librariesAll: () => [ROOT, 'admin', 'libraries'] as const,
  libraries: () => [ROOT, 'admin', 'libraries', 'list'] as const,
  library: (libraryId: string) => [ROOT, 'admin', 'libraries', 'detail', libraryId] as const,
  scanStatus: () => [ROOT, 'admin', 'libraries', 'scan-status'] as const,
  folder: (path?: string | null) => [ROOT, 'admin', 'fs', path ?? null] as const,
  mediaFilesAll: () => [ROOT, 'admin', 'media-files'] as const,
  mediaFiles: (filters: Filters<MediaFileListOptions> = {}) =>
    [ROOT, 'admin', 'media-files', compact(filters)] as const,
  metadataStatus: () => [ROOT, 'admin', 'metadata-status'] as const,
};

export const queryKeys = {
  all: [ROOT] as const,
  public: publicKeys,
  account: accountKeys,
  profile: profileKeys,
  admin: adminKeys,
};

export type QueryKeys = typeof queryKeys;
