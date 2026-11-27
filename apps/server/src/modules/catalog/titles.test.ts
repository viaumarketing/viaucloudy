import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PersonDetail, SearchResponse, SeasonEpisodes, TitleCard, TitleDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { mediaFiles } from '../../db/schema';
import {
  daysAgo,
  requester,
  restrictPlanLibraries,
  seedCollection,
  seedCredit,
  seedFile,
  seedLibrary,
  seedMovie,
  seedPerson,
  seedProgress,
  seedShow,
  setPlanQuality,
} from './catalog.fixtures';
import { availableQualities } from './titles';

describe('catalog titles', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const detail = async (token: string, id: string) => {
    const res = await req('GET', `/titles/${id}`, token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<TitleDetail>();
  };

  describe('GET /titles/:id', () => {
    it('returns the full movie detail', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const movie = await seedMovie(t, movies, {
        title: 'Inception',
        originalTitle: 'Inception',
        year: 2010,
        genres: ['Action', 'Science Fiction'],
        tagline: 'Your mind is the scene of the crime.',
        trailerYoutubeKey: 'YoHD9XEInc0',
        addedAt: daysAgo(400),
        file: { width: 3840, height: 1600, audio: ['en', 'fr', null], subs: ['en', 'es'], externalSubs: ['de', 'en'] },
      });
      const director = await seedPerson(t, 'Christopher Nolan', 'profile-nolan');
      const producer = await seedPerson(t, 'Emma Thomas');
      await seedCredit(t, movie.id, director.id, 'director');
      await seedCredit(t, movie.id, director.id, 'writer');
      await seedCredit(t, movie.id, producer.id, 'producer');
      for (let i = 0; i < 20; i++) {
        const actor = await seedPerson(t, `Actor ${String(i).padStart(2, '0')}`, `profile-${i}`);
        await seedCredit(t, movie.id, actor.id, 'cast', { character: `Role ${i}`, sortOrder: i });
      }
      const coll = await seedCollection(t, { name: 'Mind Benders', showOnHome: false, titleIds: [movie.id] });

      const d = await detail(u.token, movie.id);
      expect(d).toMatchObject({
        id: movie.id,
        type: 'movie',
        title: 'Inception',
        year: 2010,
        genres: ['Action', 'Science Fiction'],
        runtimeMinutes: 120,
        seasonCount: null,
        badge: null,
        tagline: 'Your mind is the scene of the crime.',
        trailerYoutubeKey: 'YoHD9XEInc0',
        seasons: [],
        playTarget: { titleId: movie.id, episodeId: null, positionMs: 0, label: 'Play' },
        userState: { inMyList: false, rating: null, progress: null },
        // 2160p file capped by the default 1080p test plan.
        availableQualities: ['480p', '720p', '1080p'],
        audioLanguages: ['en', 'fr'],
        subtitleLanguages: ['de', 'en', 'es'],
        collections: [{ id: coll.id, name: 'Mind Benders' }],
      });
      expect(d.cast).toHaveLength(15);
      expect(d.cast[0]).toEqual({ id: expect.any(String), name: 'Actor 00', role: 'cast', character: 'Role 0', profileImage: 'profile-0' });
      expect(d.cast.map((c) => c.name)).not.toContain('Actor 15');
      expect(d.crew.map((c) => [c.name, c.role])).toEqual([
        ['Christopher Nolan', 'director'],
        ['Christopher Nolan', 'writer'],
      ]);
    });

    it('caps qualities by the plan and by the best file', async () => {
      expect(availableQualities(4, '720p')).toEqual(['480p', '720p']);
      expect(availableQualities(2, '2160p')).toEqual(['480p', '720p']);
      expect(availableQualities(0, '2160p')).toEqual([]);

      const u = await t.createUser();
      await setPlanQuality(t, u.user.id, '2160p');
      const movies = await seedLibrary(t, { type: 'movies' });
      const uhd = await seedMovie(t, movies, { title: 'UHD', file: { width: 3840, height: 2160 } });
      const hd = await seedMovie(t, movies, { title: 'HD', file: { width: 1280, height: 720 } });
      expect((await detail(u.token, uhd.id)).availableQualities).toEqual(['480p', '720p', '1080p', '2160p']);
      expect((await detail(u.token, hd.id)).availableQualities).toEqual(['480p', '720p']);
      await setPlanQuality(t, u.user.id, '480p');
      expect((await detail(u.token, uhd.id)).availableQualities).toEqual(['480p']);
    });

    it('lists seasons with episodes (specials last) and aggregates languages over episode files', async () => {
      const u = await t.createUser();
      const shows = await seedLibrary(t, { type: 'shows' });
      const { show } = await seedShow(t, shows, {
        title: 'Breaking Bad',
        seasons: [
          { number: 0, episodes: 2 },
          { number: 1, episodes: 7 },
          { number: 2, episodes: 13, withoutFiles: [13] },
        ],
        emptySeasons: [3],
        file: { width: 1280, height: 720, audio: ['en'], subs: ['es'] },
      });
      const creator = await seedPerson(t, 'Vince Gilligan');
      await seedCredit(t, show.id, creator.id, 'creator');

      const d = await detail(u.token, show.id);
      expect(d.seasonCount).toBe(2);
      expect(d.runtimeMinutes).toBeNull();
      expect(d.seasons.map((s) => [s.seasonNumber, s.episodeCount, s.name])).toEqual([
        [1, 7, 'Season 1'],
        [2, 13, 'Season 2'],
        [0, 2, 'Specials'],
      ]);
      expect(d.crew).toEqual([expect.objectContaining({ name: 'Vince Gilligan', role: 'creator' })]);
      expect(d.availableQualities).toEqual(['480p', '720p']);
      expect(d.audioLanguages).toEqual(['en']);
      expect(d.subtitleLanguages).toEqual(['es']);
      expect(d.playTarget).toMatchObject({ label: 'Play S1:E1', positionMs: 0 });
    });

    it('is 404 for titles the profile may not see and 400 for malformed ids', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const disabled = await seedLibrary(t, { type: 'movies', isEnabled: false });
      const mature = await seedMovie(t, movies, { title: 'Mature', maturityLevel: 18 });
      const hidden = await seedMovie(t, movies, { title: 'Hidden', maturityLevel: 0, isHidden: true });
      const noFile = await seedMovie(t, movies, { title: 'No File', maturityLevel: 0, playable: false });
      const missing = await seedMovie(t, movies, { title: 'Missing', maturityLevel: 0, file: { missing: true } });
      const off = await seedMovie(t, disabled, { title: 'Disabled Library', maturityLevel: 0 });
      for (const id of [mature.id, hidden.id, noFile.id, missing.id, off.id, '00000000-0000-4000-8000-000000000000']) {
        const res = await req('GET', `/titles/${id}`, kid.token);
        expect(res.statusCode).toBe(404);
        expect(res.json().error.code).toBe('not_found');
      }
      expect((await req('GET', '/titles/not-a-uuid', kid.token)).statusCode).toBe(400);
    });

    it('respects the plan library restriction', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      const movie = await seedMovie(t, movies, { title: 'Allowed' });
      const { show } = await seedShow(t, shows, { title: 'Not In Plan', seasons: [{ number: 1, episodes: 1 }] });
      await restrictPlanLibraries(t, u.user.id, [movies.id]);
      expect((await req('GET', `/titles/${movie.id}`, u.token)).statusCode).toBe(200);
      expect((await req('GET', `/titles/${show.id}`, u.token)).statusCode).toBe(404);
      expect((await req('GET', `/titles/${show.id}/seasons/1`, u.token)).statusCode).toBe(404);
      const browse = (await req('GET', '/catalog/browse', u.token)).json<{ items: TitleCard[] }>();
      expect(browse.items.map((i) => i.title)).toEqual(['Allowed']);
    });
  });

  describe('play targets', () => {
    it('labels movies Play / Resume', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const fresh = await seedMovie(t, movies, { title: 'Fresh' });
      const started = await seedMovie(t, movies, { title: 'Started' });
      const done = await seedMovie(t, movies, { title: 'Done' });
      await seedProgress(t, { profileId: u.profileId, titleId: started.id, positionMs: 754_000 });
      await seedProgress(t, { profileId: u.profileId, titleId: done.id, positionMs: 5_990_000, completed: true });

      expect((await detail(u.token, fresh.id)).playTarget).toEqual({ titleId: fresh.id, episodeId: null, positionMs: 0, label: 'Play' });
      expect((await detail(u.token, started.id)).playTarget).toEqual({ titleId: started.id, episodeId: null, positionMs: 754_000, label: 'Resume' });
      expect((await detail(u.token, done.id)).playTarget).toEqual({ titleId: done.id, episodeId: null, positionMs: 0, label: 'Play' });
      expect((await detail(u.token, done.id)).userState.progress).toBe(1);
      expect((await detail(u.token, started.id)).userState.progress).toBeCloseTo(754_000 / 6_000_000);
    });

    it('labels shows Play S1:E1 / Resume S2:E3 / Play S2:E4', async () => {
      const u = await t.createUser();
      const shows = await seedLibrary(t, { type: 'shows' });
      const spec = { seasons: [{ number: 1, episodes: 2 }, { number: 2, episodes: 4 }] };
      const neverWatched = await seedShow(t, shows, { title: 'Never', ...spec });
      const inProgress = await seedShow(t, shows, { title: 'In Progress', ...spec });
      const completed = await seedShow(t, shows, { title: 'Completed', ...spec });
      const finished = await seedShow(t, shows, { title: 'Finished', ...spec });
      const firstMissing = await seedShow(t, shows, { title: 'First Missing', seasons: [{ number: 1, episodes: 3, withoutFiles: [1] }] });
      const p = u.profileId;
      await seedProgress(t, { profileId: p, titleId: inProgress.show.id, episodeId: inProgress.ep(1, 1).id, positionMs: 10, completed: true, updatedAt: daysAgo(3) });
      await seedProgress(t, { profileId: p, titleId: inProgress.show.id, episodeId: inProgress.ep(2, 3).id, positionMs: 600_000, updatedAt: daysAgo(1) });
      await seedProgress(t, { profileId: p, titleId: completed.show.id, episodeId: completed.ep(2, 3).id, positionMs: 2_700_000, completed: true });
      await seedProgress(t, { profileId: p, titleId: finished.show.id, episodeId: finished.ep(2, 4).id, positionMs: 2_700_000, completed: true });

      const target = async (id: string) => (await detail(u.token, id)).playTarget;
      expect(await target(neverWatched.show.id)).toEqual({ titleId: neverWatched.show.id, episodeId: neverWatched.ep(1, 1).id, positionMs: 0, label: 'Play S1:E1' });
      expect(await target(inProgress.show.id)).toEqual({ titleId: inProgress.show.id, episodeId: inProgress.ep(2, 3).id, positionMs: 600_000, label: 'Resume S2:E3' });
      expect(await target(completed.show.id)).toEqual({ titleId: completed.show.id, episodeId: completed.ep(2, 4).id, positionMs: 0, label: 'Play S2:E4' });
      expect(await target(finished.show.id)).toMatchObject({ episodeId: finished.ep(1, 1).id, label: 'Play S1:E1' });
      expect(await target(firstMissing.show.id)).toMatchObject({ episodeId: firstMissing.ep(1, 2).id, label: 'Play S1:E2' });

      // Card progress: in-progress episode ratio, "next up" not started → 0, finished show → 1.
      expect((await detail(u.token, inProgress.show.id)).userState.progress).toBeCloseTo(0.1);
      expect((await detail(u.token, completed.show.id)).userState.progress).toBe(0);
      expect((await detail(u.token, finished.show.id)).userState.progress).toBe(1);
      expect((await detail(u.token, neverWatched.show.id)).userState.progress).toBeNull();
    });
  });

  describe('unreadable media files (ffprobe failed)', () => {
    const UNREADABLE = 'ffprobe: invalid data found when processing input';

    it('keeps a title out of the catalog while its only files are unreadable, back once a re-probe succeeds', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      const movie = await seedMovie(t, movies, { title: 'Broken Reel', file: { probeError: UNREADABLE } });
      const { show } = await seedShow(t, shows, {
        title: 'Broken Tapes',
        seasons: [{ number: 1, episodes: 2, unreadableFiles: [1, 2] }],
      });
      await seedMovie(t, movies, { title: 'Working Reel' });

      for (const id of [movie.id, show.id]) {
        expect((await req('GET', `/titles/${id}`, u.token)).statusCode).toBe(404);
      }
      expect((await req('GET', `/titles/${show.id}/seasons/1`, u.token)).statusCode).toBe(404);
      const browse = (await req('GET', '/catalog/browse', u.token)).json<{ items: TitleCard[] }>();
      expect(browse.items.map((i) => i.title)).toEqual(['Working Reel']);
      const search = (await req('GET', '/search?q=broken', u.token)).json<SearchResponse>();
      expect(search.results).toEqual([]);

      // A later scan that probes the file successfully makes it playable again.
      await t.db.update(mediaFiles).set({ probeError: null }).where(eq(mediaFiles.titleId, movie.id));
      expect((await detail(u.token, movie.id)).playTarget).toEqual({ titleId: movie.id, episodeId: null, positionMs: 0, label: 'Play' });
    });

    it('ignores unreadable files for play targets, episode availability, qualities, languages and durations', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      // A working 720p cut plus an unreadable file whose stale facts (2160p, French, longer) must not leak.
      const movie = await seedMovie(t, movies, { title: 'Two Cuts', file: { width: 1280, height: 720, durationMs: 3_000_000, audio: ['en'] } });
      await seedFile(t, movies.id, { titleId: movie.id }, { width: 3840, height: 2160, durationMs: 9_000_000, audio: ['fr'], subs: ['fr'], probeError: UNREADABLE });
      await seedProgress(t, { profileId: u.profileId, titleId: movie.id, positionMs: 1_500_000, durationMs: 0 });
      const firstBroken = await seedShow(t, shows, { title: 'First Broken', seasons: [{ number: 1, episodes: 3, unreadableFiles: [1] }] });
      const middleBroken = await seedShow(t, shows, { title: 'Middle Broken', seasons: [{ number: 1, episodes: 3, unreadableFiles: [2] }] });
      await seedProgress(t, {
        profileId: u.profileId,
        titleId: middleBroken.show.id,
        episodeId: middleBroken.ep(1, 1).id,
        positionMs: 2_700_000,
        durationMs: 2_700_000,
        completed: true,
      });

      const m = await detail(u.token, movie.id);
      expect(m.availableQualities).toEqual(['480p', '720p']);
      expect(m.audioLanguages).toEqual(['en']);
      expect(m.subtitleLanguages).toEqual([]);
      expect(m.userState.progress).toBeCloseTo(0.5); // measured against the working file's duration

      expect((await detail(u.token, firstBroken.show.id)).playTarget).toMatchObject({
        episodeId: firstBroken.ep(1, 2).id,
        label: 'Play S1:E2',
      });
      const season = (await req('GET', `/titles/${firstBroken.show.id}/seasons/1`, u.token)).json<SeasonEpisodes>();
      expect(season.episodes.map((e) => [e.episodeNumber, e.available])).toEqual([
        [1, false],
        [2, true],
        [3, true],
      ]);
      // "Next up" after S1:E1 skips the unreadable S1:E2.
      expect((await detail(u.token, middleBroken.show.id)).playTarget).toMatchObject({
        episodeId: middleBroken.ep(1, 3).id,
        label: 'Play S1:E3',
      });
    });
  });

  describe('progress without a stored duration', () => {
    it('falls back to the file duration, then the runtime — the same value everywhere', async () => {
      const u = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      // Playback stores durationMs 0 when ffprobe reported no duration.
      const withFile = await seedMovie(t, movies, { title: 'File Duration', file: { durationMs: 4_000_000 } });
      const runtimeOnly = await seedMovie(t, movies, { title: 'Runtime Only', runtimeMinutes: 100, file: { durationMs: 0 } });
      const s = await seedShow(t, shows, { title: 'Show', seasons: [{ number: 1, episodes: 2 }], file: { durationMs: 2_000_000 } });
      await seedProgress(t, { profileId: u.profileId, titleId: withFile.id, positionMs: 1_000_000, durationMs: 0, updatedAt: daysAgo(3) });
      await seedProgress(t, { profileId: u.profileId, titleId: runtimeOnly.id, positionMs: 1_500_000, durationMs: 0, updatedAt: daysAgo(2) });
      await seedProgress(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(1, 1).id, positionMs: 1_000_000, durationMs: 0, updatedAt: daysAgo(1) });

      expect((await detail(u.token, withFile.id)).userState.progress).toBeCloseTo(0.25);
      expect((await detail(u.token, runtimeOnly.id)).userState.progress).toBeCloseTo(0.25); // 1.5M of 100 min
      expect((await detail(u.token, s.show.id)).userState.progress).toBeCloseTo(0.5);
      const season = (await req('GET', `/titles/${s.show.id}/seasons/1`, u.token)).json<SeasonEpisodes>();
      expect(season.episodes.map((e) => e.progress)).toEqual([0.5, null]);

      const home = (await req('GET', '/catalog/home', u.token)).json<{ rows: Array<{ id: string; items: Array<{ title: string; continue?: { durationMs: number; progress: number }; userState?: { progress: number | null } }> }> }>();
      const cw = home.rows.find((r) => r.id === 'continue')!;
      expect(cw.items.map((i) => [i.title, i.continue!.durationMs, i.continue!.progress, i.userState!.progress])).toEqual([
        ['Show', 2_000_000, 0.5, 0.5],
        ['Runtime Only', 6_000_000, 0.25, 0.25],
        ['File Duration', 4_000_000, 0.25, 0.25],
      ]);
    });
  });

  describe('GET /titles/:id/seasons/:n', () => {
    it('lists episodes with availability and the profile progress', async () => {
      const u = await t.createUser();
      const other = await t.createUser();
      const shows = await seedLibrary(t, { type: 'shows' });
      const s = await seedShow(t, shows, {
        title: 'Show',
        seasons: [{ number: 1, episodes: 4, withoutFiles: [4] }, { number: 2, episodes: 1 }],
        emptySeasons: [3],
      });
      await seedProgress(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(1, 1).id, positionMs: 2_700_000, durationMs: 2_700_000, completed: true });
      await seedProgress(t, { profileId: u.profileId, titleId: s.show.id, episodeId: s.ep(1, 2).id, positionMs: 900_000, durationMs: 2_700_000 });
      await seedProgress(t, { profileId: other.profileId, titleId: s.show.id, episodeId: s.ep(1, 3).id, positionMs: 900_000 });

      const res = await req('GET', `/titles/${s.show.id}/seasons/1`, u.token);
      expect(res.statusCode).toBe(200);
      const body = res.json<SeasonEpisodes>();
      expect(body.season).toMatchObject({ seasonNumber: 1, episodeCount: 4, name: 'Season 1' });
      expect(body.episodes.map((e) => [e.episodeNumber, e.available, e.completed, e.positionMs])).toEqual([
        [1, true, true, 2_700_000],
        [2, true, false, 900_000],
        [3, true, false, null], // another account's progress never leaks
        [4, false, false, null],
      ]);
      expect(body.episodes[0]!.progress).toBe(1);
      expect(body.episodes[1]!.progress).toBeCloseTo(1 / 3);
      expect(body.episodes[2]!.progress).toBeNull();
      expect(body.episodes[0]).toMatchObject({ titleId: s.show.id, name: 'Episode 1.1', runtimeMinutes: 45, still: 'still-1-1' });

      expect((await req('GET', `/titles/${s.show.id}/seasons/3`, u.token)).statusCode).toBe(404); // no episodes
      expect((await req('GET', `/titles/${s.show.id}/seasons/9`, u.token)).statusCode).toBe(404);
      expect((await req('GET', `/titles/${s.show.id}/seasons/-1`, u.token)).statusCode).toBe(400);
      const movies = await seedLibrary(t, { type: 'movies' });
      const movie = await seedMovie(t, movies, { title: 'Movie' });
      expect((await req('GET', `/titles/${movie.id}/seasons/1`, u.token)).statusCode).toBe(404);
    });
  });

  describe('GET /titles/:id/similar', () => {
    it('ranks by shared genres, then type, then popularity, excluding the title and invisible ones', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const movies = await seedLibrary(t, { type: 'movies' });
      const shows = await seedLibrary(t, { type: 'shows' });
      const source = await seedMovie(t, movies, { title: 'Source', genres: ['Animation', 'Family', 'Comedy'], maturityLevel: 0 });
      await seedMovie(t, movies, { title: 'Two Shared', genres: ['Animation', 'Family'], maturityLevel: 0, popularity: 1 });
      await seedMovie(t, movies, { title: 'One Shared Popular', genres: ['Comedy'], maturityLevel: 0, popularity: 90 });
      await seedShow(t, shows, { title: 'One Shared Show', genres: ['Comedy'], maturityLevel: 0, popularity: 95, seasons: [{ number: 1, episodes: 1 }] });
      await seedMovie(t, movies, { title: 'Unrelated', genres: ['Western'], maturityLevel: 0, popularity: 100 });
      await seedMovie(t, movies, { title: 'Three Shared But Mature', genres: ['Animation', 'Family', 'Comedy'], maturityLevel: 18 });

      const res = await req('GET', `/titles/${source.id}/similar`, kid.token);
      expect(res.statusCode).toBe(200);
      expect(res.json<TitleCard[]>().map((c) => c.title)).toEqual(['Two Shared', 'One Shared Popular', 'One Shared Show', 'Unrelated']);
      expect((await req('GET', `/titles/${source.id}/similar?limit=1`, kid.token)).json<TitleCard[]>()).toHaveLength(1);
    });
  });

  describe('GET /people/:id', () => {
    it('lists only titles the profile may see', async () => {
      const kid = await t.createUser({ profile: { isKids: true, maturityLevel: 7 } });
      const adult = await t.createUser();
      const movies = await seedLibrary(t, { type: 'movies' });
      const family = await seedMovie(t, movies, { title: 'Family Film', maturityLevel: 0, popularity: 1 });
      const thriller = await seedMovie(t, movies, { title: 'Thriller', maturityLevel: 18, popularity: 2 });
      const actor = await seedPerson(t, 'Versatile Actor', 'profile-va');
      const adultOnly = await seedPerson(t, 'Adult Only');
      await seedCredit(t, family.id, actor.id, 'cast');
      await seedCredit(t, thriller.id, actor.id, 'cast');
      await seedCredit(t, thriller.id, adultOnly.id, 'director');

      const forKid = (await req('GET', `/people/${actor.id}`, kid.token)).json<PersonDetail>();
      expect(forKid).toMatchObject({ id: actor.id, name: 'Versatile Actor', profileImage: 'profile-va' });
      expect(forKid.titles.map((x) => x.title)).toEqual(['Family Film']);
      const forAdult = (await req('GET', `/people/${actor.id}`, adult.token)).json<PersonDetail>();
      expect(forAdult.titles.map((x) => x.title)).toEqual(['Thriller', 'Family Film']);
      expect((await req('GET', `/people/${adultOnly.id}`, kid.token)).statusCode).toBe(404);
      expect((await req('GET', '/people/00000000-0000-4000-8000-000000000000', adult.token)).statusCode).toBe(404);
    });
  });
});
