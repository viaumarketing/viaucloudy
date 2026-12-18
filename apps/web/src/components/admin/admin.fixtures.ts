import {
  SETTINGS_SECRET_MASK,
  type AdminActiveSession,
  type AdminInvite,
  type AdminPlan,
  type AdminSettings,
  type AdminStats,
  type AdminTitle,
  type AdminTitleDetail,
  type AdminUser,
  type Library,
} from '@vyntrix/contracts';

// Fictional test data for the admin dashboard tests.

/** Settings as GET /admin/settings returns them (secrets masked). */
export function makeSettings(overrides: { values?: Record<string, unknown>; envOverridden?: string[]; secretsSet?: string[] } = {}): AdminSettings {
  const secrets = ['metadata.tmdbApiKey', 'metadata.tvdbApiKey', 'metadata.tvdbPin', 'mail.smtpUrl'];
  const env: Record<string, string> = {
    'metadata.tmdbApiKey': 'TMDB_API_KEY',
    'metadata.tvdbApiKey': 'TVDB_API_KEY',
    'metadata.tvdbPin': 'TVDB_PIN',
    'mail.smtpUrl': 'SMTP_URL',
    'mail.from': 'MAIL_FROM',
    'transcoding.hwAccel': 'HW_ACCEL',
  };
  const secretsSet = overrides.secretsSet ?? [];
  const envOverridden = overrides.envOverridden ?? [];
  const values: Record<string, unknown> = {
    'server.name': 'Cloud Nine',
    'registration.open': false,
    'metadata.language': 'en',
    'metadata.country': 'US',
    'legal.operatorName': '',
    'legal.contactEmail': '',
    'legal.termsMarkdown': '',
    'legal.termsUrl': '',
    'legal.privacyMarkdown': '',
    'legal.privacyUrl': '',
    'mail.from': 'Cloud Nine <no-reply@cloudnine.test>',
    'transcoding.hwAccel': 'none',
    'transcoding.maxConcurrent': 3,
    'transcoding.preset': 'veryfast',
    'transcoding.allowHevcOutput': false,
    ...Object.fromEntries(secrets.map((k) => [k, secretsSet.includes(k) ? SETTINGS_SECRET_MASK : ''])),
    ...overrides.values,
  };
  return {
    values,
    envOverridden,
    secretsSet,
    fields: Object.keys(values).map((key) => ({
      key,
      secret: secrets.includes(key),
      public: false,
      envVar: env[key] ?? null,
      envOverridden: envOverridden.includes(key),
      default: '',
    })),
  };
}


export const ADMIN_IDS = {
  basicPlan: 'aaaaaaaa-0000-4000-8000-000000000001',
  standardPlan: 'aaaaaaaa-0000-4000-8000-000000000002',
  invite: '99999999-0000-4000-8000-000000000001',
  movies: 'bbbbbbbb-0000-4000-8000-000000000001',
  shows: 'bbbbbbbb-0000-4000-8000-000000000002',
  title: 'cccccccc-0000-4000-8000-000000000001',
  member: 'dddddddd-0000-4000-8000-000000000001',
  session: 'eeeeeeee-0000-4000-8000-000000000001',
  file: 'ffffffff-0000-4000-8000-000000000001',
} as const;

const NOW = '2026-11-20T10:00:00.000Z';

export function makeAdminPlan(overrides: Partial<AdminPlan> = {}): AdminPlan {
  return {
    id: ADMIN_IDS.standardPlan,
    slug: 'family',
    name: 'Family',
    description: 'Two screens in Full HD.',
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    libraryNames: null,
    isActive: true,
    isDefault: false,
    sortOrder: 1,
    restrictLibraries: false,
    libraryIds: [],
    subscriberCount: 3,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** A second level: one screen, movies only, the default for new sign-ups. */
export const makeBasicPlan = (overrides: Partial<AdminPlan> = {}): AdminPlan =>
  makeAdminPlan({
    id: ADMIN_IDS.basicPlan,
    slug: 'friends',
    name: 'Friends',
    description: null,
    maxStreams: 1,
    maxProfiles: 2,
    maxQuality: '720p',
    restrictLibraries: true,
    libraryIds: [ADMIN_IDS.movies],
    libraryNames: ['Movies'],
    isDefault: true,
    sortOrder: 0,
    subscriberCount: 1,
    ...overrides,
  });

export function makeAdminInvite(overrides: Partial<AdminInvite> = {}): AdminInvite {
  return {
    id: ADMIN_IDS.invite,
    note: 'Grandma',
    planId: ADMIN_IDS.standardPlan,
    planName: 'Family',
    accessDays: null,
    maxUses: 5,
    uses: 1,
    expiresAt: '2026-12-04T10:00:00.000Z',
    revokedAt: null,
    status: 'active',
    createdBy: { id: 'dddddddd-0000-4000-8000-0000000000ff', email: 'owner@example.test' },
    createdAt: NOW,
    ...overrides,
  };
}

/** GET /admin/stats with quiet numbers (nothing that needs attention unless overridden). */
export function makeAdminStats(overrides: Partial<AdminStats> = {}): AdminStats {
  return {
    users: { total: 6, newLast30d: 2, disabled: 0 },
    access: {
      active: 4,
      waiting: 0,
      endedLast30d: 1,
      byPlan: [
        { planId: ADMIN_IDS.basicPlan, name: 'Friends', count: 1 },
        { planId: ADMIN_IDS.standardPlan, name: 'Family', count: 3 },
      ],
    },
    library: { movies: 12, shows: 3, episodes: 40, files: 52, totalSizeBytes: 50 * 1024 ** 3, unmatched: 0, unmatchedTitles: 0, missingFiles: 0 },
    streams: { active: 1, transcoding: 0 },
    plays: { last24h: 3, last7d: 20 },
    topTitles: [],
    ...overrides,
  };
}

export function makeLibrary(overrides: Partial<Library> = {}): Library {
  const id = overrides.id ?? ADMIN_IDS.movies;
  return {
    id,
    name: 'Movies',
    type: 'movies',
    paths: ['/media/Movies'],
    metadataProvider: 'tmdb',
    language: 'en',
    country: 'US',
    isEnabled: true,
    watchForChanges: true,
    scanIntervalMinutes: 360,
    sortOrder: 0,
    lastScanStartedAt: NOW,
    lastScanCompletedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    titleCount: 12,
    fileCount: 14,
    unmatchedCount: 0,
    missingCount: 0,
    unmatchedTitleCount: 0,
    totalSizeBytes: 50 * 1024 ** 3,
    scan: { libraryId: id, state: 'idle', progress: null, currentPath: null, startedAt: null, lastSummary: null },
    ...overrides,
  };
}

export function makeAdminTitle(overrides: Partial<AdminTitle> = {}): AdminTitle {
  return {
    id: ADMIN_IDS.title,
    libraryId: ADMIN_IDS.movies,
    libraryName: 'Movies',
    type: 'movie',
    title: 'Harbor Lights',
    originalTitle: null,
    year: 2021,
    contentRating: 'PG',
    maturityLevel: 7,
    metadataStatus: 'matched',
    metadataProvider: 'tmdb',
    metadataUpdatedAt: NOW,
    tmdbId: 4242,
    tvdbId: null,
    imdbId: null,
    isLocked: false,
    isHidden: false,
    availableFrom: null,
    images: { poster: null, backdrop: null, thumb: null, logo: null },
    fileCount: 1,
    missingFileCount: 0,
    seasonCount: 0,
    episodeCount: 0,
    addedAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function makeAdminTitleDetail(overrides: Partial<AdminTitleDetail> = {}): AdminTitleDetail {
  return {
    ...makeAdminTitle(),
    sortTitle: 'Harbor Lights',
    overview: 'A lighthouse keeper and a stray dog.',
    tagline: null,
    releaseDate: '2021-05-01',
    endDate: null,
    status: null,
    runtimeMinutes: 101,
    originalLanguage: 'en',
    countries: ['US'],
    studios: ['Paper Boat Pictures'],
    popularity: 1,
    voteAverage: null,
    voteCount: null,
    trailerYoutubeKey: null,
    folderPath: '/media/Movies/Harbor Lights (2021)',
    genres: ['Drama', 'Family'],
    collections: [],
    seasons: [],
    mediaFiles: [],
    ...overrides,
  };
}

export function makeAdminUser(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: ADMIN_IDS.member,
    email: 'june@example.test',
    displayName: 'June',
    role: 'user',
    createdAt: NOW,
    lastLoginAt: NOW,
    disabled: false,
    disabledAt: null,
    subscription: null,
    profileCount: 1,
    deviceCount: 1,
    ...overrides,
  };
}

export function makeActiveSession(overrides: Partial<AdminActiveSession> = {}): AdminActiveSession {
  return {
    id: ADMIN_IDS.session,
    userId: ADMIN_IDS.member,
    userEmail: 'june@example.test',
    profileName: 'June',
    profileId: 'dddddddd-0000-4000-8000-0000000000aa',
    deviceName: 'Living room TV',
    platform: 'android_tv',
    titleId: ADMIN_IDS.title,
    titleName: 'Harbor Lights',
    episodeId: null,
    episodeLabel: null,
    method: 'transcode',
    quality: '720p',
    state: 'playing',
    positionMs: 600_000,
    durationMs: 6_000_000,
    ip: '192.168.1.20',
    startedAt: NOW,
    lastHeartbeatAt: NOW,
    transcode: { videoCodec: 'h264', audioCodec: 'aac', hwAccel: 'vaapi', speed: 0.8 },
    ...overrides,
  };
}
