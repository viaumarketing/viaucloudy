import {
  SETTINGS_SECRET_MASK,
  type AdminActiveSession,
  type AdminPlan,
  type AdminSettings,
  type AdminTitle,
  type AdminTitleDetail,
  type AdminUser,
  type Library,
} from '@viaucloudy/contracts';

// Fictional test data for the admin dashboard tests.

/** Settings as GET /admin/settings returns them (secrets masked). */
export function makeSettings(overrides: { values?: Record<string, unknown>; envOverridden?: string[]; secretsSet?: string[] } = {}): AdminSettings {
  const secrets = ['metadata.tmdbApiKey', 'metadata.tvdbApiKey', 'metadata.tvdbPin', 'billing.stripeSecretKey', 'billing.stripeWebhookSecret', 'mail.smtpUrl'];
  const env: Record<string, string> = {
    'metadata.tmdbApiKey': 'TMDB_API_KEY',
    'metadata.tvdbApiKey': 'TVDB_API_KEY',
    'metadata.tvdbPin': 'TVDB_PIN',
    'billing.stripeSecretKey': 'STRIPE_SECRET_KEY',
    'billing.stripeWebhookSecret': 'STRIPE_WEBHOOK_SECRET',
    'billing.stripePublishableKey': 'STRIPE_PUBLISHABLE_KEY',
    'mail.smtpUrl': 'SMTP_URL',
    'mail.from': 'MAIL_FROM',
    'transcoding.hwAccel': 'HW_ACCEL',
  };
  const secretsSet = overrides.secretsSet ?? [];
  const envOverridden = overrides.envOverridden ?? [];
  const values: Record<string, unknown> = {
    'server.name': 'Cloud Nine',
    'registration.open': true,
    'metadata.language': 'en',
    'metadata.country': 'US',
    'billing.stripePublishableKey': '',
    'billing.currency': 'usd',
    'billing.automaticTax': false,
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
    slug: 'standard',
    name: 'Standard',
    description: 'Two screens in Full HD.',
    priceCents: 1399,
    currency: 'usd',
    interval: 'month',
    trialDays: 0,
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    features: ['Watch on 2 screens at once', 'Full HD'],
    isFeatured: true,
    libraryNames: null,
    isActive: true,
    sortOrder: 1,
    restrictLibraries: false,
    libraryIds: [],
    stripeProductId: null,
    stripePriceId: null,
    subscriberCount: 3,
    createdAt: NOW,
    updatedAt: NOW,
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
