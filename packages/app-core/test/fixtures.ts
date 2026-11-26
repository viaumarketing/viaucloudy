import type {
  AuthTokens,
  HomeResponse,
  Me,
  Plan,
  PlaybackInfo,
  Profile,
  SubscriptionSummary,
  TitleCard,
  TitleDetail,
} from '@viaucloudy/contracts';

// Fictional demo content only.

export const IDS = {
  user: '11111111-1111-4111-8111-111111111111',
  otherUser: '11111111-1111-4111-8111-222222222222',
  device: '22222222-2222-4222-8222-222222222222',
  adult: '33333333-3333-4333-8333-333333333331',
  kids: '33333333-3333-4333-8333-333333333332',
  movie: '44444444-4444-4444-8444-444444444441',
  show: '44444444-4444-4444-8444-444444444442',
  other: '44444444-4444-4444-8444-444444444443',
  ep1: '55555555-5555-4555-8555-555555555551',
  ep2: '55555555-5555-4555-8555-555555555552',
  plan: '66666666-6666-4666-8666-666666666661',
  premium: '66666666-6666-4666-8666-666666666662',
  sub: '77777777-7777-4777-8777-777777777771',
  session1: '88888888-8888-4888-8888-888888888881',
  session2: '88888888-8888-4888-8888-888888888882',
  mediaFile: '99999999-9999-4999-8999-999999999991',
} as const;

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: IDS.adult,
    name: 'Robin',
    avatar: 'cloud-03',
    avatarUrl: '/api/v1/profiles/avatars/cloud-03.svg',
    isKids: false,
    maturityLevel: 18,
    hasPin: false,
    language: 'en',
    subtitleLanguage: null,
    audioLanguage: null,
    autoplayNextEpisode: true,
    autoplayPreviews: true,
    ...overrides,
  };
}

export const kidsProfile = () =>
  makeProfile({ id: IDS.kids, name: 'Pip', isKids: true, maturityLevel: 7, avatar: 'kids-01' });

export function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: IDS.plan,
    slug: 'standard',
    name: 'Standard',
    description: 'Two screens in Full HD',
    priceCents: 999,
    currency: 'usd',
    interval: 'month',
    trialDays: 0,
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    maxDownloadDevices: 0,
    features: [],
    isFeatured: true,
    libraryNames: null,
    ...overrides,
  };
}

export function makeSubscription(overrides: Partial<SubscriptionSummary> = {}): SubscriptionSummary {
  return {
    id: IDS.sub,
    plan: makePlan(),
    provider: 'stripe',
    status: 'active',
    currentPeriodEnd: '2026-12-26T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    trialEnd: null,
    ...overrides,
  };
}

export function makeMe(overrides: Partial<Me> = {}): Me {
  return {
    user: {
      id: IDS.user,
      email: 'robin@example.test',
      displayName: 'Robin',
      role: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    profile: makeProfile(),
    subscription: makeSubscription(),
    entitlements: {
      active: true,
      planName: 'Standard',
      maxStreams: 2,
      maxProfiles: 5,
      maxQuality: '1080p',
      downloadsEnabled: false,
      isStaff: false,
    },
    deviceId: IDS.device,
    ...overrides,
  };
}

export function makeTokens(overrides: Partial<AuthTokens> = {}): AuthTokens {
  const me = makeMe();
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresIn: 900,
    user: me.user,
    profileId: IDS.adult,
    ...overrides,
  };
}

export function makeCard(overrides: Partial<TitleCard> = {}): TitleCard {
  return {
    id: IDS.movie,
    type: 'movie',
    title: 'Lanterns Over Larkspur',
    year: 2024,
    maturityLevel: 13,
    contentRating: 'PG-13',
    runtimeMinutes: 112,
    seasonCount: null,
    genres: ['Drama'],
    images: { poster: 'poster-larkspur', backdrop: 'backdrop-larkspur', thumb: null, logo: null },
    badge: null,
    addedAt: '2026-10-01T00:00:00.000Z',
    userState: { inMyList: false, rating: null, progress: null },
    ...overrides,
  };
}

export const showCard = (overrides: Partial<TitleCard> = {}) =>
  makeCard({
    id: IDS.show,
    type: 'show',
    title: 'The Quiet Orbit',
    runtimeMinutes: null,
    seasonCount: 2,
    genres: ['Sci-Fi'],
    ...overrides,
  });

export function makeTitleDetail(overrides: Partial<TitleDetail> = {}): TitleDetail {
  return {
    ...makeCard(),
    overview: 'A lighthouse keeper’s daughter maps the lantern routes of a drifting valley.',
    tagline: null,
    originalTitle: null,
    releaseDate: '2024-03-01',
    endDate: null,
    status: 'Released',
    countries: ['US'],
    studios: [],
    voteAverage: 7.4,
    trailerYoutubeKey: null,
    cast: [],
    crew: [],
    seasons: [],
    playTarget: { titleId: IDS.movie, episodeId: null, positionMs: 0, label: 'Play' },
    userState: { inMyList: false, rating: null, progress: null },
    availableQualities: ['720p', '1080p'],
    audioLanguages: ['en'],
    subtitleLanguages: ['en'],
    collections: [],
    ...overrides,
  };
}

export function makeHome(cards: TitleCard[] = [makeCard(), showCard()]): HomeResponse {
  return {
    billboard: null,
    rows: [
      {
        id: 'continue',
        title: 'Continue Watching',
        kind: 'continue_watching',
        items: cards.map((c) => ({
          ...c,
          continue: {
            episodeId: null,
            episodeLabel: null,
            positionMs: 60_000,
            durationMs: 600_000,
            progress: 0.1,
          },
        })),
        hasMore: false,
        nextCursor: null,
      },
      { id: 'mylist', title: 'My List', kind: 'my_list', items: [], hasMore: false, nextCursor: null },
      {
        id: 'trending',
        title: 'Trending Now',
        kind: 'standard',
        items: cards,
        hasMore: true,
        nextCursor: 'c1',
      },
    ],
  };
}

export function makePlaybackInfo(overrides: Partial<PlaybackInfo> = {}): PlaybackInfo {
  return {
    sessionId: IDS.session1,
    method: 'transcode',
    streamType: 'hls',
    streamUrl: `/api/v1/stream/${IDS.session1}/master.m3u8?token=t1&v=0`,
    mimeType: 'application/vnd.apple.mpegurl',
    streamToken: 't1',
    mediaFileId: IDS.mediaFile,
    durationMs: 1_800_000,
    startPositionMs: 0,
    quality: '1080p',
    title: { id: IDS.show, title: 'The Quiet Orbit', type: 'show', logo: null, backdrop: null },
    episode: {
      id: IDS.ep1,
      titleId: IDS.show,
      seasonNumber: 1,
      episodeNumber: 1,
      name: 'Low Tide on Europa',
      overview: null,
      airDate: null,
      runtimeMinutes: 30,
      still: null,
      available: true,
      progress: null,
      positionMs: null,
      completed: false,
      label: 'S1:E1',
    },
    audioTracks: [
      {
        index: 1,
        language: 'en',
        label: 'English · Stereo (AAC)',
        codec: 'aac',
        channels: 2,
        isDefault: true,
      },
      {
        index: 2,
        language: 'fr',
        label: 'Français · Stereo (AAC)',
        codec: 'aac',
        channels: 2,
        isDefault: false,
      },
    ],
    subtitleTracks: [
      {
        id: 'sub-en',
        kind: 'external',
        language: 'en',
        label: 'English',
        isForced: false,
        isHearingImpaired: false,
        url: `/api/v1/stream/${IDS.session1}/subtitles/sub-en.vtt?token=t1`,
        requiresBurnIn: false,
      },
      {
        id: 'e5',
        kind: 'embedded',
        language: 'de',
        label: 'Deutsch (PGS)',
        isForced: false,
        isHearingImpaired: false,
        url: null,
        requiresBurnIn: true,
      },
    ],
    selectedAudioIndex: 1,
    selectedSubtitleId: null,
    markers: { introStartMs: 30_000, introEndMs: 90_000, creditsStartMs: 1_700_000 },
    nextEpisode: {
      titleId: IDS.show,
      episodeId: IDS.ep2,
      seasonNumber: 1,
      episodeNumber: 2,
      name: 'The Ice Choir',
      still: null,
      runtimeMinutes: 31,
      label: 'S1:E2',
    },
    heartbeatIntervalMs: 10_000,
    ...overrides,
  };
}

/** An (unsigned) access token shaped like the server's JWT: `sub` = user, `pid` = selected profile. */
export function makeJwt(
  claims: { sub?: string; pid?: string | null; [claim: string]: unknown } = {},
): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = { sub: IDS.user, sid: 'session-1', did: IDS.device, role: 'member', ...claims };
  if (payload.pid === null) delete payload.pid;
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}
