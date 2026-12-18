/** Demo accounts: one per access situation, plus a family with several profiles. */

export const DEMO_PASSWORD = 'vyntrix-demo';
export const DEMO_PIN = '1234';
export const DEMO_EMAIL_DOMAIN = 'vyntrix.test';

export type DemoRating = 'up' | 'down' | 'love';

/** Episode reference: `S1E2`. */
export type EpisodeRef = `S${number}E${number}`;

export interface DemoActivity {
  /** Finished viewings (they become history, Top 10 votes and "Because you watched" sources). */
  watched?: Array<{ title: string; episode?: EpisodeRef; daysAgo: number }>;
  /** Partly watched (Continue Watching), `progress` as a fraction of the file. */
  inProgress?: Array<{ title: string; episode?: EpisodeRef; progress: number; hoursAgo: number }>;
  myList?: string[];
  ratings?: Record<string, DemoRating>;
}

export interface DemoProfile {
  name: string;
  avatar: string;
  isKids?: boolean;
  maturityLevel?: 0 | 7 | 13 | 16 | 18;
  pin?: string;
  subtitleLanguage?: string;
  activity?: DemoActivity;
}

export interface DemoAccount {
  key: string;
  email: string;
  displayName: string;
  /** The owner is created through registration (first account); everyone else through the admin API. */
  role: 'owner' | 'user';
  /** Slug of the access level an admin gives the account. */
  plan: DemoLevel | null;
  /** Had `lapsedPlan`, which has since ended (no access now). */
  lapsedPlan?: DemoLevel;
  /** What the account is for (printed in the credentials table). */
  purpose: string;
  /** The first profile is the account's default profile (renamed if needed). */
  profiles: DemoProfile[];
}

/** `friends` and `family` are the levels every server starts with; the seed adds `one-screen` (see DEMO_LEVELS). */
export type DemoLevel = 'one-screen' | 'friends' | 'family';

/** Levels the seed creates when they are missing (the default ones come from the access module). */
export const DEMO_LEVELS = [
  {
    slug: 'one-screen',
    name: 'One screen',
    description: 'Everything in HD, on one screen at a time.',
    maxStreams: 1,
    maxProfiles: 2,
    maxQuality: '720p',
    sortOrder: 30,
  },
] as const;

const email = (local: string) => `${local}@${DEMO_EMAIL_DOMAIN}`;

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    key: 'owner',
    email: email('owner'),
    displayName: 'Avery',
    role: 'owner',
    plan: null,
    purpose: 'Server owner: admin dashboard, always has access',
    profiles: [
      {
        name: 'Avery',
        avatar: 'avatar-19',
        activity: {
          watched: [{ title: 'lanternfall', daysAgo: 2 }],
          inProgress: [{ title: 'salt-flat-signal', progress: 0.35, hoursAgo: 20 }],
          myList: ['summit-of-echoes', 'lighthouse-accord'],
        },
      },
    ],
  },
  {
    key: 'single',
    email: email('single'),
    displayName: 'Basil',
    role: 'user',
    plan: 'one-screen',
    purpose: 'One screen level: 720p, 1 screen, 2 profiles',
    profiles: [
      {
        name: 'Basil',
        avatar: 'avatar-03',
        activity: {
          watched: [
            { title: 'ironwood-parade', daysAgo: 6 },
            { title: 'copperline', daysAgo: 4 },
            { title: 'lanternfall', daysAgo: 1 },
            { title: 'crumbs-and-co', episode: 'S1E1', daysAgo: 3 },
            { title: 'crumbs-and-co', episode: 'S1E2', daysAgo: 2 },
          ],
          inProgress: [{ title: 'crumbs-and-co', episode: 'S1E3', progress: 0.4, hoursAgo: 5 }],
          myList: ['recipe-for-rain', 'velvet-undertow'],
          ratings: { 'ironwood-parade': 'down', copperline: 'up' },
        },
      },
    ],
  },
  {
    key: 'friend',
    email: email('friend'),
    displayName: 'Stella',
    role: 'user',
    plan: 'friends',
    purpose: 'Friends level: 1080p, 2 screens',
    profiles: [
      {
        name: 'Stella',
        avatar: 'avatar-13',
        subtitleLanguage: 'en',
        activity: {
          watched: [
            { title: 'quiet-frequency', daysAgo: 5 },
            { title: 'lanternfall', daysAgo: 3 },
            { title: 'meridian-drift', daysAgo: 1 },
            { title: 'lighthouse-accord', episode: 'S1E1', daysAgo: 2 },
          ],
          inProgress: [
            { title: 'velvet-undertow', progress: 0.42, hoursAgo: 3 },
            { title: 'lighthouse-accord', episode: 'S1E2', progress: 0.55, hoursAgo: 26 },
          ],
          myList: ['hollow-moon', 'kitsune-circuit', 'copperline'],
          ratings: { lanternfall: 'love', 'meridian-drift': 'up', 'ironwood-parade': 'down' },
        },
      },
    ],
  },
  {
    key: 'full',
    email: email('full'),
    displayName: 'Paz',
    role: 'user',
    plan: 'family',
    purpose: 'Family level: 4K, 4 screens',
    profiles: [
      {
        name: 'Paz',
        avatar: 'avatar-16',
        activity: {
          watched: [
            { title: 'summit-of-echoes', daysAgo: 4 },
            { title: 'lanternfall', daysAgo: 2 },
            { title: 'kitsune-circuit', episode: 'S1E1', daysAgo: 6 },
            { title: 'kitsune-circuit', episode: 'S1E2', daysAgo: 5 },
            { title: 'kitsune-circuit', episode: 'S1E3', daysAgo: 1 },
          ],
          inProgress: [{ title: 'northbound-static', progress: 0.3, hoursAgo: 8 }],
          myList: ['salt-flat-signal', 'moonlit-greenhouse', 'nebula-couriers'],
          ratings: { 'summit-of-echoes': 'love', 'kitsune-circuit': 'up' },
        },
      },
    ],
  },
  {
    key: 'lapsed',
    email: email('lapsed'),
    displayName: 'Leo',
    role: 'user',
    plan: null,
    lapsedPlan: 'friends',
    purpose: 'No access any more (its Friends level ended): the "ask the server owner" screens',
    profiles: [{ name: 'Leo', avatar: 'avatar-08' }],
  },
  {
    key: 'family',
    email: email('family'),
    displayName: 'Rivera Family',
    role: 'user',
    plan: 'family',
    purpose: `Family: 4 profiles incl. Kids and a PIN-locked adult (PIN ${DEMO_PIN})`,
    profiles: [
      {
        name: 'Marco',
        avatar: 'avatar-22',
        activity: {
          watched: [
            { title: 'northbound-static', daysAgo: 2 },
            { title: 'meridian-drift', daysAgo: 3 },
            { title: 'nebula-couriers', episode: 'S1E1', daysAgo: 20 },
            { title: 'nebula-couriers', episode: 'S1E2', daysAgo: 19 },
            { title: 'nebula-couriers', episode: 'S1E3', daysAgo: 18 },
          ],
          inProgress: [{ title: 'nebula-couriers', episode: 'S2E1', progress: 0.6, hoursAgo: 30 }],
          myList: ['hollow-moon'],
          ratings: { 'northbound-static': 'up' },
        },
      },
      {
        name: 'Elena',
        avatar: 'avatar-14',
        pin: DEMO_PIN,
        activity: {
          watched: [
            { title: 'moonlit-greenhouse', daysAgo: 6 },
            { title: 'recipe-for-rain', daysAgo: 4 },
            { title: 'lighthouse-accord', episode: 'S1E1', daysAgo: 12 },
            { title: 'lighthouse-accord', episode: 'S1E2', daysAgo: 11 },
            { title: 'lighthouse-accord', episode: 'S1E3', daysAgo: 10 },
          ],
          inProgress: [{ title: 'lighthouse-accord', episode: 'S2E1', progress: 0.25, hoursAgo: 12 }],
          myList: ['cartographers-daughter', 'velvet-undertow'],
          ratings: { 'moonlit-greenhouse': 'love' },
        },
      },
      {
        name: 'Teo',
        avatar: 'avatar-12',
        maturityLevel: 13,
        activity: {
          watched: [{ title: 'meridian-drift', daysAgo: 1 }],
          inProgress: [{ title: 'kitsune-circuit', episode: 'S1E1', progress: 0.5, hoursAgo: 2 }],
          myList: ['nebula-couriers', 'northbound-static'],
        },
      },
      {
        name: 'Kids',
        avatar: 'avatar-30',
        isKids: true,
        activity: {
          watched: [
            { title: 'paper-comets', daysAgo: 3 },
            { title: 'puddle-and-pip', episode: 'S1E1', daysAgo: 2 },
            { title: 'puddle-and-pip', episode: 'S1E2', daysAgo: 1 },
          ],
          inProgress: [
            { title: 'pocket-dragons', progress: 0.5, hoursAgo: 4 },
            { title: 'puddle-and-pip', episode: 'S1E3', progress: 0.3, hoursAgo: 1 },
          ],
          myList: ['paper-comets'],
          ratings: { 'pocket-dragons': 'love' },
        },
      },
    ],
  },
];
