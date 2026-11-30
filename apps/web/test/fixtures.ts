import type { AuthTokens, EntitlementsSummary, Me, Profile } from '@viaucloudy/contracts';

// Fictional people and profiles only.

export const IDS = {
  user: '11111111-1111-4111-8111-111111111111',
  device: '22222222-2222-4222-8222-222222222222',
  adult: '33333333-3333-4333-8333-333333333331',
  kids: '33333333-3333-4333-8333-333333333332',
  locked: '33333333-3333-4333-8333-333333333333',
  teen: '33333333-3333-4333-8333-333333333334',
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
export const lockedProfile = () =>
  makeProfile({ id: IDS.locked, name: 'Quinn', hasPin: true, avatar: 'space-02' });
/** A teen's 13+ profile: not a kids profile, but restricted (below 18+) like one. */
export const teenProfile = () => makeProfile({ id: IDS.teen, name: 'Sky', maturityLevel: 13, avatar: 'space-02' });

export function makeEntitlements(overrides: Partial<EntitlementsSummary> = {}): EntitlementsSummary {
  return {
    active: true,
    planName: 'Standard',
    maxStreams: 2,
    maxProfiles: 5,
    maxQuality: '1080p',
    downloadsEnabled: false,
    isStaff: false,
    ...overrides,
  };
}

export function makeMe(
  overrides: {
    role?: Me['user']['role'];
    profile?: Profile | null;
    entitlements?: Partial<EntitlementsSummary>;
  } = {},
): Me {
  const role = overrides.role ?? 'user';
  const staff = role !== 'user';
  return {
    user: {
      id: IDS.user,
      email: 'robin@example.test',
      displayName: 'Robin',
      role,
      createdAt: '2026-01-02T03:04:05.000Z',
    },
    profile: overrides.profile === undefined ? makeProfile() : overrides.profile,
    subscription: null,
    entitlements: makeEntitlements({ isStaff: staff, ...overrides.entitlements }),
    deviceId: IDS.device,
  };
}

/**
 * The access token the server issues for `me`. JWT-shaped, because the clients read its `sub` / `pid` claims locally
 * (they never verify it), e.g. before sending a request again; its first part names the profile so tests can tell
 * tokens apart: `token-<profile id | none>.<claims>.sig`.
 */
export function accessTokenFor(me: Me): string {
  const claims = btoa(JSON.stringify({ sub: me.user.id, ...(me.profile ? { pid: me.profile.id } : {}) }));
  return `token-${me.profile?.id ?? 'none'}.${claims}.sig`;
}

export function makeTokens(me: Me): AuthTokens {
  return {
    accessToken: accessTokenFor(me),
    expiresIn: 900,
    user: me.user,
    profileId: me.profile?.id ?? null,
  };
}
