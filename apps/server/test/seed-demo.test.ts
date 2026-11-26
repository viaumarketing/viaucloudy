import { execFile } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { and, count, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maturityFromRating, type HomeResponse, type TitleCardPage } from '@viaucloudy/contracts';
import { auditLog, collections, devices, mediaFiles, myList, plans, sessions, subscriptions, titles, users, watchHistory, watchProgress } from '../src/db/schema';
import { BillingModuleService } from '../src/modules/billing/service';
import { LAPSED_GRANT_NOTE } from '../scripts/demo/accounts';
import { DEMO_SEED_DEVICE_NAME, injectFetch } from '../scripts/demo/api';
import { DEMO_ACCOUNTS, DEMO_CATALOG } from '../scripts/demo/catalog';
import { runDemoChecks } from '../scripts/demo/check';
import { resetAllowed } from '../scripts/demo/reset';
import type { DemoAccount } from '../scripts/demo/catalog/accounts';
import type { DemoCatalog, DemoMovie, DemoShow } from '../scripts/demo/catalog/types';
import { planDemoMedia } from '../scripts/demo/media/generate';
import { episodeFile, libraryDirs, movieFile, movieFolder, showFolder } from '../scripts/demo/media/paths';
import { DEMO_SEED_AUDIT_ACTION, seedDemo, type SeedDemoResult } from '../scripts/demo/seed';
import { planMovies, planShows } from '../src/modules/library/planner';
import { isAvatarKey } from '../src/modules/profiles/avatars';
import { createTestContext, type TestContext } from './helpers';

/** A tiny catalog with the same variety as the real one: MP4 + sidecar subs, MKV + embedded subs, a show. */
const palette = { base: '#07090F', from: '#4C8DFF', to: '#9B6BFF', accent: '#FFD166' };
const tiny = { width: 320, height: 180, durationSec: 4 } as const;
const base = { countries: ['US'], studios: ['Test Studio'], originalLanguage: 'en', popularity: 10, voteAverage: 7, voteCount: 10, palette, addedDaysAgo: 3 };

const movieA: DemoMovie = {
  ...base,
  slug: 'glass-orchard',
  title: 'Glass Orchard',
  year: 2020,
  releaseDate: '2020-01-01',
  tagline: 'Test tagline',
  overview: 'A fictional test movie.',
  genres: ['Drama', 'Mystery'],
  contentRating: 'R',
  runtimeMinutes: 101,
  motif: 'orbs',
  credits: [
    { person: 'p1', role: 'director' },
    { person: 'p2', role: 'cast', character: 'Lead' },
  ],
  media: { container: 'mp4', video: 'h264', ...tiny, audio: ['eng'], sidecarSubtitles: [{ tag: 'en' }] },
};
const movieB: DemoMovie = {
  ...base,
  slug: 'button-moon',
  title: 'Button Moon Picnic',
  year: 2021,
  releaseDate: '2021-01-01',
  tagline: 'Test tagline',
  overview: 'A fictional kids movie.',
  genres: ['Animation', 'Kids'],
  contentRating: 'G',
  runtimeMinutes: 80,
  motif: 'stars',
  credits: [{ person: 'p2', role: 'cast', character: 'Narrator' }],
  media: { container: 'mkv', video: 'h264', ...tiny, audio: ['eng', 'spa'], embeddedSubtitles: ['eng'] },
};
const show: DemoShow = {
  ...base,
  slug: 'tin-harbor',
  title: 'Tin Harbor',
  year: 2022,
  releaseDate: '2022-01-01',
  tagline: 'Test tagline',
  overview: 'A fictional test show.',
  genres: ['Comedy', 'Drama'],
  contentRating: 'TV-14',
  motif: 'waves',
  status: 'Returning Series',
  credits: [{ person: 'p1', role: 'creator' }],
  media: { container: 'mp4', video: 'h264', ...tiny, durationSec: 6, audio: ['eng'] },
  markers: { introStartSec: 1, introEndSec: 2, creditsBeforeEndSec: 1 },
  upcoming: { season: 1, episode: 3, name: 'Soon', overview: 'Airs in two days.', inDays: 2 },
  seasons: [
    {
      number: 1,
      airDate: '2022-01-01',
      overview: 'Season one.',
      episodes: [
        { name: 'Pilot Light', overview: 'First.', runtimeMinutes: 22 },
        { name: 'Second Wind', overview: 'Second.', runtimeMinutes: 23 },
      ],
    },
  ],
};
const catalog: DemoCatalog = {
  people: [
    { key: 'p1', name: 'Testa Fictionalia' },
    { key: 'p2', name: 'Ondrej Placeholder' },
  ],
  movies: [movieA, movieB],
  shows: [show],
  collections: [{ name: 'Test Picks', description: 'Fictional picks', titles: ['button-moon', 'tin-harbor'] }],
};

const accounts: DemoAccount[] = [
  { key: 'owner', email: 'owner@viaucloudy.test', displayName: 'Owner', role: 'owner', plan: null, purpose: 'owner', profiles: [{ name: 'Owner', avatar: 'avatar-01' }] },
  {
    key: 'standard',
    email: 'standard@viaucloudy.test',
    displayName: 'Stella',
    role: 'user',
    plan: 'standard',
    purpose: 'subscriber',
    profiles: [
      {
        name: 'Stella',
        avatar: 'avatar-02',
        activity: {
          watched: [{ title: 'button-moon', daysAgo: 1 }],
          inProgress: [{ title: 'glass-orchard', progress: 0.5, hoursAgo: 2 }],
          myList: ['tin-harbor'],
          ratings: { 'glass-orchard': 'love' },
        },
      },
    ],
  },
  { key: 'lapsed', email: 'lapsed@viaucloudy.test', displayName: 'Leo', role: 'user', plan: null, lapsedPlan: 'basic', purpose: 'lapsed', profiles: [{ name: 'Leo', avatar: 'avatar-03' }] },
  {
    key: 'family',
    email: 'family@viaucloudy.test',
    displayName: 'Family',
    role: 'user',
    plan: 'premium',
    purpose: 'family',
    profiles: [
      { name: 'Marco', avatar: 'avatar-04' },
      { name: 'Elena', avatar: 'avatar-05', pin: '1234' },
      { name: 'Kids', avatar: 'avatar-30', isKids: true, activity: { inProgress: [{ title: 'button-moon', progress: 0.25, hoursAgo: 1 }] } },
    ],
  },
];

const PASSWORD = 'viaucloudy-demo';
const HELPERS = path.resolve(__dirname, '../../../scripts/dev-stack/helpers.mjs');

/** `helpers.mjs needs-seed`: exit code + printed reason. */
async function needsSeed(databaseUrl: string, configDir: string, mediaDir: string): Promise<{ code: number; out: string }> {
  return promisify(execFile)('node', [HELPERS, 'needs-seed', databaseUrl, configDir, mediaDir]).then(
    ({ stdout }) => ({ code: 0, out: stdout.trim() }),
    (err: { code: number; stdout: string; stderr: string }) => ({ code: err.code, out: `${err.stdout}${err.stderr}`.trim() }),
  );
}

describe('demo seed', () => {
  let t: TestContext;
  let mediaDir: string;
  let first: SeedDemoResult;

  beforeAll(async () => {
    t = await createTestContext();
    await t.reset();
    mediaDir = path.join(t.config.mediaRoots[0]!, 'demo');
    await mkdir(mediaDir, { recursive: true });
    first = await seedDemo(t.app, { mediaDir, catalog, accounts, artworkCacheDir: null, mediaConcurrency: 2 });
  }, 180_000);
  afterAll(() => t.close());

  const login = async (email: string, profile: string, pin?: string) => {
    const res = await t.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: PASSWORD, device: { name: 'test', platform: 'web' } } });
    expect(res.statusCode).toBe(200);
    const account = res.json<{ accessToken: string }>().accessToken;
    const list = (await t.app.inject({ method: 'GET', url: '/api/v1/profiles', headers: t.bearer(account) })).json<Array<{ id: string; name: string }>>();
    const id = list.find((p) => p.name === profile)!.id;
    const sel = await t.app.inject({ method: 'POST', url: '/api/v1/auth/profile', headers: t.bearer(account), payload: { profileId: id, ...(pin ? { pin } : {}) } });
    return { status: sel.statusCode, token: sel.json<{ accessToken?: string }>().accessToken ?? '', body: sel.json() };
  };

  it('generates the media, scans it and applies the fictional metadata', async () => {
    expect(first.media.files).toBe(5); // 2 movies + 2 episodes + 1 sidecar subtitle
    expect(first.titles).toEqual({ movies: 2, shows: 1, episodes: 3 });
    expect(first.metadata).toMatchObject({ applied: 3, skipped: 0, missing: [] });
    const rows = await t.db.select().from(titles);
    expect(rows.every((r) => r.metadataStatus === 'matched' && r.isLocked && r.tmdbId === null && r.tvdbId === null)).toBe(true);
    expect(rows.find((r) => r.title === 'Button Moon Picnic')).toMatchObject({ contentRating: 'G', maturityLevel: 0 });
    // Every file follows docs/MEDIA_NAMING.md: the real scanner placed all of them.
    const unmatched = await t.db.select({ n: count() }).from(mediaFiles).where(eq(mediaFiles.matchStatus, 'unmatched'));
    expect(unmatched[0]!.n).toBe(0);
    // Scanner refresh jobs were recorded but never run (no provider lookups for fictional titles).
    expect(t.jobs.autoRun).toBe(true);
    expect((await t.db.select().from(auditLog).where(eq(auditLog.action, DEMO_SEED_AUDIT_ACTION))).length).toBe(1);
  });

  it('signs out of and forgets the sessions it opened', async () => {
    expect(await t.db.select().from(devices).where(eq(devices.name, DEMO_SEED_DEVICE_NAME))).toEqual([]);
    expect(await t.db.select().from(sessions).where(isNull(sessions.revokedAt))).toEqual([]);
  });

  it('passes the end-to-end demo checks (sign-in, rows, artwork, playback, kids, PIN, lapsed)', async () => {
    const results = await runDemoChecks({ baseUrl: 'http://demo-check.invalid', accounts, fetch: injectFetch(t.app) });
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(results.map((r) => r.name)).toEqual([
      'health',
      'subscriber sign-in',
      'home rows',
      'title detail + artwork',
      'playback (browser)',
      'playback (HLS, 480p cap)',
      'kids profile',
      'PIN-locked profile',
      'lapsed account',
    ]);
  }, 120_000);

  it('serves the generated artwork through the image endpoint', async () => {
    const [row] = await t.db.select().from(titles).where(eq(titles.title, 'Glass Orchard'));
    for (const [key, type] of [
      [row!.posterKey, 'image/webp'],
      [row!.logoKey, 'image/webp'],
    ] as const) {
      const res = await t.app.inject({ method: 'GET', url: `/api/v1/images/${key}?w=342` });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(type);
    }
  });

  it('creates subscribers whose home rows have content', async () => {
    const { status, token } = await login('standard@viaucloudy.test', 'Stella');
    expect(status).toBe(200);
    const home = (await t.app.inject({ method: 'GET', url: '/api/v1/catalog/home', headers: t.bearer(token) })).json<HomeResponse>();
    const kinds = home.rows.map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['continue_watching', 'top10', 'my_list', 'because_you_watched', 'collection']));
    const row = (kind: string) => home.rows.find((r) => r.kind === kind)!.items.map((i) => i.title);
    expect(row('continue_watching')).toEqual(['Glass Orchard']);
    expect(row('because_you_watched')).toEqual(['Tin Harbor']); // shares Drama, not watched yet
    expect(row('my_list')).toEqual(['Tin Harbor']);
    expect(home.billboard).not.toBeNull();
  });

  it('sets up kids, PIN-locked and lapsed accounts', async () => {
    const kids = await login('family@viaucloudy.test', 'Kids');
    const browse = (await t.app.inject({ method: 'GET', url: '/api/v1/catalog/browse', headers: t.bearer(kids.token) })).json<TitleCardPage>();
    expect(browse.items.map((c) => c.title)).toEqual(['Button Moon Picnic']);
    expect((await login('family@viaucloudy.test', 'Elena')).body).toMatchObject({ error: { code: 'profile_pin_required' } });
    expect((await login('family@viaucloudy.test', 'Elena', '1234')).status).toBe(200);
    const lapsed = await login('lapsed@viaucloudy.test', 'Leo');
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/catalog/home', headers: t.bearer(lapsed.token) });
    expect(res.json()).toMatchObject({ error: { code: 'subscription_required' } });
  });

  it('is idempotent', async () => {
    const snapshot = async () => ({
      users: (await t.db.select({ n: count() }).from(users))[0]!.n,
      titles: (await t.db.select({ n: count() }).from(titles))[0]!.n,
      progress: (await t.db.select({ n: count() }).from(watchProgress))[0]!.n,
      history: (await t.db.select({ n: count() }).from(watchHistory))[0]!.n,
      list: (await t.db.select({ n: count() }).from(myList))[0]!.n,
      collections: (await t.db.select({ n: count() }).from(collections))[0]!.n,
      devices: (await t.db.select({ n: count() }).from(devices))[0]!.n,
      sessions: (await t.db.select({ n: count() }).from(sessions))[0]!.n,
      subscriptions: (await t.db.select({ n: count() }).from(subscriptions))[0]!.n,
    });
    const before = await snapshot();
    const again = await seedDemo(t.app, { mediaDir, catalog, accounts, artworkCacheDir: null });
    expect(again.media).toMatchObject({ generated: 0, reused: 5 });
    expect(again.metadata).toMatchObject({ applied: 0, skipped: 3 });
    expect(again.activity).toEqual({ profiles: 2, progressItems: 0, listItems: 0, ratings: 0 });
    expect(again.accounts.every((a) => !a.created)).toBe(true);
    expect(await snapshot()).toEqual(before);
  }, 60_000);

  it('tells dev-stack to repair a demo whose artwork or media files are gone', async () => {
    const url = t.config.databaseUrl;
    expect(await needsSeed(url, t.config.configDir, mediaDir)).toMatchObject({ code: 1 });
    // A database that outlived its files (e.g. /tmp was cleared): the next `up` must re-seed.
    expect(await needsSeed(url, path.join(t.config.configDir, 'elsewhere'), mediaDir)).toMatchObject({ code: 0, out: expect.stringContaining('demo images are missing') });
    const [row] = await t.db.select().from(titles).where(eq(titles.title, 'Glass Orchard'));
    const poster = path.join(t.config.configDir, 'images', row!.posterKey!.slice(5, 7), `${row!.posterKey}.jpg`);
    await rm(poster);
    expect(await needsSeed(url, t.config.configDir, mediaDir)).toMatchObject({ code: 0, out: expect.stringContaining('1 of') });
    const [file] = await t.db.select().from(mediaFiles).where(eq(mediaFiles.titleId, row!.id));
    await rm(file!.path);
    // The repair seed puts both back (and nothing else changes).
    const repaired = await seedDemo(t.app, { mediaDir, catalog, accounts, artworkCacheDir: null });
    expect(repaired.media.generated).toBe(1);
    await expect(stat(poster)).resolves.toBeTruthy();
    await expect(stat(file!.path)).resolves.toBeTruthy();
    expect(await needsSeed(url, t.config.configDir, mediaDir)).toMatchObject({ code: 1 });
    expect(await needsSeed(url.replace(/\/[^/]+$/, '/viaucloudy_no_such_db'), t.config.configDir, mediaDir)).toMatchObject({ code: 2 });
  }, 60_000);

  it('finishes a lapsed account whose run was interrupted before the grant was ended', async () => {
    const billing = t.app.services.billing as BillingModuleService;
    const [lapsed] = await t.db.select().from(users).where(eq(users.email, 'lapsed@viaucloudy.test'));
    const [standard] = await t.db.select().from(plans).where(eq(plans.slug, 'standard'));
    const live = () => t.db.select().from(subscriptions).where(and(eq(subscriptions.userId, lapsed!.id), eq(subscriptions.status, 'active')));
    await billing.grantManualSubscription({ userId: lapsed!.id, planId: standard!.id, note: LAPSED_GRANT_NOTE });
    await seedDemo(t.app, { mediaDir, catalog, accounts, artworkCacheDir: null });
    expect(await live()).toEqual([]);
    // A grant an admin made afterwards is theirs: the seed leaves it alone.
    await billing.grantManualSubscription({ userId: lapsed!.id, planId: standard!.id, note: 'Comped by support' });
    await seedDemo(t.app, { mediaDir, catalog, accounts, artworkCacheDir: null });
    expect(await live()).toHaveLength(1);
    await billing.revokeSubscriptions(lapsed!.id);
  }, 60_000);

  it('only lets --reset wipe empty or demo databases', async () => {
    expect(await resetAllowed(t.db, accounts)).toEqual({ ok: true });
    expect(await resetAllowed(t.db, [{ email: 'someone-else@example.com', role: 'owner' }])).toMatchObject({ ok: false });
  });
});

describe('demo catalog data', () => {
  const mediaDir = '/media/demo';
  const dirs = libraryDirs(mediaDir);

  it('names every file so the real scanner recognises it (docs/MEDIA_NAMING.md)', () => {
    const files = planDemoMedia(DEMO_CATALOG, mediaDir).map((f) => f.path);
    const videos = files.filter((f) => !f.endsWith('.srt'));
    const movies = planMovies([dirs.movies], videos.filter((f) => f.startsWith(dirs.movies)).sort());
    for (const m of DEMO_CATALOG.movies) {
      expect(movies.get(movieFile(mediaDir, m)), m.slug).toMatchObject({ kind: 'movie', key: movieFolder(mediaDir, m), year: m.year });
    }
    const shows = planShows([dirs.shows], videos.filter((f) => f.startsWith(dirs.shows)).sort());
    for (const s of DEMO_CATALOG.shows) {
      for (const season of s.seasons) {
        season.episodes.forEach((ep, i) => {
          expect(shows.get(episodeFile(mediaDir, s, season.number, i + 1, ep.name)), `${s.slug} ${season.number}x${i + 1}`).toMatchObject({
            kind: 'episode',
            key: showFolder(mediaDir, s),
            seasonNumber: season.number,
            episodeNumbers: [i + 1],
          });
        });
      }
    }
  });

  it('only refers to people, titles, episodes, plans and avatars that exist', () => {
    const people = new Set(DEMO_CATALOG.people.map((p) => p.key));
    const all = [...DEMO_CATALOG.movies, ...DEMO_CATALOG.shows];
    const slugs = new Set(all.map((t) => t.slug));
    expect(slugs.size).toBe(all.length);
    for (const t of all) for (const c of t.credits) expect(people.has(c.person), `${t.slug}: ${c.person}`).toBe(true);
    for (const c of DEMO_CATALOG.collections) for (const slug of c.titles) expect(slugs.has(slug), slug).toBe(true);
    const episodeExists = (slug: string, ref?: string) => {
      if (!ref) return DEMO_CATALOG.movies.some((m) => m.slug === slug);
      const [, s, e] = /^S(\d+)E(\d+)$/.exec(ref)!.map(Number);
      return DEMO_CATALOG.shows.some((show) => show.slug === slug && (show.seasons.find((x) => x.number === s)?.episodes.length ?? 0) >= e!);
    };
    for (const a of DEMO_ACCOUNTS) {
      expect(a.email.endsWith('@viaucloudy.test')).toBe(true);
      for (const p of a.profiles) {
        expect(isAvatarKey(p.avatar), p.avatar).toBe(true);
        const act = p.activity ?? {};
        for (const w of [...(act.watched ?? []), ...(act.inProgress ?? [])]) expect(episodeExists(w.title, w.episode), `${p.name}: ${w.title} ${w.episode ?? ''}`).toBe(true);
        for (const slug of [...(act.myList ?? []), ...Object.keys(act.ratings ?? {})]) expect(slugs.has(slug), slug).toBe(true);
      }
    }
    expect(DEMO_ACCOUNTS.map((a) => a.email)).toEqual(
      expect.arrayContaining(['owner@viaucloudy.test', 'basic@viaucloudy.test', 'standard@viaucloudy.test', 'premium@viaucloudy.test', 'lapsed@viaucloudy.test']),
    );
  });

  it('keeps the kids profile on kids-rated titles', () => {
    const kids = DEMO_ACCOUNTS.flatMap((a) => a.profiles).find((p) => p.isKids)!;
    const rating = new Map([...DEMO_CATALOG.movies, ...DEMO_CATALOG.shows].map((t) => [t.slug, t.contentRating]));
    const touched = [...(kids.activity?.watched ?? []), ...(kids.activity?.inProgress ?? [])].map((w) => w.title);
    for (const slug of touched) expect(maturityFromRating(rating.get(slug)), slug).toBeLessThanOrEqual(7);
  });
});
