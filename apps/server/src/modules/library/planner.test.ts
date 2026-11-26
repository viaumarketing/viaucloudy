import { describe, expect, it } from 'vitest';
import { planMovies, planShows, toParsedInfo, type PlannedEpisode, type PlannedMovie } from './planner';
import { indexSubsFolders, matchSidecarSubtitles } from './subtitles';

const M = '/media/movies';
const S = '/media/shows';

const movie = (plan: Map<string, unknown>, file: string) => plan.get(file) as PlannedMovie;
const episode = (plan: Map<string, unknown>, file: string) => plan.get(file) as PlannedEpisode;

describe('planMovies', () => {
  it('keys a movie by its folder and prefers the folder name', () => {
    const files = [`${M}/Inception (2010) {tmdb-27205}/inception.2010.1080p.bluray.mkv`];
    const plan = planMovies([M], files);
    expect(movie(plan, files[0]!)).toMatchObject({
      kind: 'movie',
      key: `${M}/Inception (2010) {tmdb-27205}`,
      title: 'Inception',
      year: 2010,
      ids: { tmdbId: 27205 },
      resolution: '1080p',
    });
  });

  it('uses the file name when the folder has no year', () => {
    const files = [`${M}/Some Folder/Heat.1995.1080p.BluRay.mkv`];
    expect(movie(planMovies([M], files), files[0]!)).toMatchObject({ key: `${M}/Some Folder`, title: 'Heat', year: 1995 });
  });

  it('groups versions, editions and parts of one movie into one title', () => {
    const dir = `${M}/Blade Runner (1982)`;
    const files = [
      `${dir}/Blade Runner (1982) - 1080p.mkv`,
      `${dir}/Blade Runner (1982) - 2160p.mkv`,
      `${dir}/Blade Runner (1982) {edition-Final Cut}.mkv`,
    ];
    const plan = planMovies([M], files);
    expect(new Set(files.map((f) => movie(plan, f).key))).toEqual(new Set([dir]));
    expect(movie(plan, files[2]!).edition).toBe('Final Cut');
  });

  it('treats Video_TS / CD folders as parts of the parent movie folder', () => {
    const dir = `${M}/Old Movie (1990)`;
    const files = [`${dir}/CD1/movie.avi`, `${dir}/CD2/movie.avi`, `${M}/Disc Movie (2001)/VIDEO_TS/VTS_01_1.VOB`];
    const plan = planMovies([M], files);
    expect(movie(plan, files[0]!)).toMatchObject({ key: dir, title: 'Old Movie', year: 1990, part: 1 });
    expect(movie(plan, files[1]!)).toMatchObject({ key: dir, part: 2 });
    expect(movie(plan, files[2]!)).toMatchObject({ key: `${M}/Disc Movie (2001)`, title: 'Disc Movie' });
  });

  it('keys loose root files by path; multi-part loose files share a key', () => {
    const files = [`${M}/Heat (1995).mkv`, `${M}/Kill Bill (2003) - part1.mkv`, `${M}/Kill Bill (2003) - part2.mkv`];
    const plan = planMovies([M], files);
    expect(movie(plan, files[0]!).key).toBe(files[0]);
    expect(movie(plan, files[1]!).key).toBe(`${M}/Kill Bill (2003).mkv`);
    expect(movie(plan, files[2]!).key).toBe(`${M}/Kill Bill (2003).mkv`);
    expect(movie(plan, files[2]!).part).toBe(2);
  });

  it('splits a folder holding several different movies', () => {
    const files = [`${M}/Collection/Alien (1979).mkv`, `${M}/Collection/Aliens (1986).mkv`];
    const plan = planMovies([M], files);
    expect(movie(plan, files[0]!)).toMatchObject({ key: files[0], title: 'Alien', year: 1979 });
    expect(movie(plan, files[1]!)).toMatchObject({ key: files[1], title: 'Aliens', year: 1986 });
  });

  it('supports several library paths', () => {
    const files = [`/media/a/X (2001)/X (2001).mkv`, `/media/b/Y (2002).mkv`, `/elsewhere/Z (2003).mkv`];
    const plan = planMovies(['/media/a', '/media/b'], files);
    expect(movie(plan, files[0]!).key).toBe('/media/a/X (2001)');
    expect(movie(plan, files[1]!).key).toBe(files[1]);
    expect(plan.get(files[2]!)).toMatchObject({ kind: 'unknown', reason: 'outside_library' });
  });
});

describe('planShows', () => {
  it('maps the canonical layout', () => {
    const show = `${S}/Breaking Bad (2008) {tvdb-81189}`;
    const files = [
      `${show}/Season 01/Breaking Bad - S01E01 - Pilot.mkv`,
      `${show}/Season 01/Breaking Bad - S01E02E03.mkv`,
      `${show}/Season 00/Breaking Bad - S00E01 - Special.mkv`,
      `${show}/Specials/Some special E02.mkv`,
      `${show}/Season 2/03 - Third.mkv`,
    ];
    const plan = planShows([S], files);
    expect(episode(plan, files[0]!)).toMatchObject({
      kind: 'episode',
      key: show,
      title: 'Breaking Bad',
      year: 2008,
      ids: { tvdbId: 81189 },
      seasonNumber: 1,
      episodeNumbers: [1],
      episodeName: 'Pilot',
    });
    expect(episode(plan, files[1]!)).toMatchObject({ seasonNumber: 1, episodeNumbers: [2, 3] });
    expect(episode(plan, files[2]!)).toMatchObject({ seasonNumber: 0, episodeNumbers: [1] });
    expect(episode(plan, files[3]!)).toMatchObject({ seasonNumber: 0, episodeNumbers: [2] });
    expect(episode(plan, files[4]!)).toMatchObject({ seasonNumber: 2, episodeNumbers: [3], episodeName: 'Third' });
  });

  it('attaches loose files and release folders to the matching clean show folder', () => {
    const files = [
      `${S}/Doctor Who (2005)/Season 01/Doctor Who - S01E01.mkv`,
      `${S}/Doctor.Who.2005.S02.1080p.BluRay-GRP/Doctor.Who.2005.S02E01.1080p.mkv`,
      `${S}/doctor.who.2005.s03e01.720p.mkv`,
    ];
    const plan = planShows([S], files);
    for (const f of files) expect(episode(plan, f).key).toBe(`${S}/Doctor Who (2005)`);
    expect(episode(plan, files[1]!).seasonNumber).toBe(2);
    expect(episode(plan, files[2]!).seasonNumber).toBe(3);
  });

  it('creates a virtual show key when no clean folder exists', () => {
    const files = [`${S}/The.Show.S01.1080p.WEB-DL/The.Show.S01E01.mkv`, `${S}/The.Show.S01E02.mkv`];
    const plan = planShows([S], files);
    expect(episode(plan, files[0]!).key).toBe(`${S}/The Show`);
    expect(episode(plan, files[1]!).key).toBe(`${S}/The Show`);
  });

  it('handles date-based and absolute numbering', () => {
    const files = [`${S}/The Daily Show/The Daily Show 2024-01-15.mkv`, `${S}/Frieren/[SubsPlease] Frieren - 05 (1080p).mkv`];
    const plan = planShows([S], files);
    expect(episode(plan, files[0]!)).toMatchObject({ seasonNumber: 2024, episodeNumbers: [115], airDate: '2024-01-15' });
    expect(episode(plan, files[1]!)).toMatchObject({ seasonNumber: 1, episodeNumbers: [5], absoluteNumber: 5 });
  });

  it('reports files it cannot place', () => {
    const files = [`${S}/Some Show/Season 1/behind the camera.mkv`, `${S}/random.mkv`];
    const plan = planShows([S], files);
    expect(plan.get(files[0]!)).toMatchObject({ kind: 'unknown', reason: 'no_episode', key: `${S}/Some Show` });
    expect(plan.get(files[1]!)).toMatchObject({ kind: 'unknown', key: null });
    expect(toParsedInfo(plan.get(files[0]!)!)).toMatchObject({ kind: 'unknown', reason: 'no_episode', title: 'Some Show' });
  });
});

describe('matchSidecarSubtitles', () => {
  it('pairs sidecars with the longest matching video name', () => {
    const dir = '/m/Show/Season 01';
    const subs = new Map([[dir, ['Show S01E01.en.srt', 'Show S01E10.en.forced.srt', 'Show S01E10.spa.sdh.ass', 'unrelated.srt']]]);
    const matches = matchSidecarSubtitles(dir, ['Show S01E01.mkv', 'Show S01E10.mkv'], subs, indexSubsFolders(subs));
    expect(matches.map((m) => [m.videoName, m.path.split('/').pop(), m.tags])).toEqual([
      ['Show S01E01.mkv', 'Show S01E01.en.srt', { language: 'en', isForced: false, isHearingImpaired: false }],
      ['Show S01E10.mkv', 'Show S01E10.en.forced.srt', { language: 'en', isForced: true, isHearingImpaired: false }],
      ['Show S01E10.mkv', 'Show S01E10.spa.sdh.ass', { language: 'es', isForced: false, isHearingImpaired: true }],
    ]);
  });

  it('accepts language-only names and Subs folders next to a single video', () => {
    const dir = '/m/Movie (2010)';
    const subs = new Map([
      [dir, ['English.srt', 'notes.srt']],
      [`${dir}/Subs`, ['2_French.srt', 'Movie (2010).de.srt']],
    ]);
    const matches = matchSidecarSubtitles(dir, ['Movie (2010).mkv'], subs, indexSubsFolders(subs));
    expect(matches.map((m) => [m.path, m.tags.language])).toEqual([
      [`${dir}/English.srt`, 'en'],
      [`${dir}/Subs/2_French.srt`, 'fr'],
      [`${dir}/Subs/Movie (2010).de.srt`, 'de'],
    ]);
  });

  it('never attaches another episode’s subtitles to the only video of a season folder', () => {
    const dir = '/m/Show/Season 01';
    const subs = new Map([
      [
        dir,
        [
          'Show - S01E02.en.srt', // E02 not downloaded yet
          'Show.S01E02.720p.HDTV.x264-GRP.en.srt',
          'Show - 1x03.fr.srt',
          'Show.S01E01.720p.HDTV.x264-GRP.de.srt', // same episode under the release name → kept
          'English.srt', // no marker → kept
        ],
      ],
      [`${dir}/Subs`, ['Show.S01E04.es.srt', 'Show.S01E01.it.srt']],
    ]);
    const matches = matchSidecarSubtitles(dir, ['Show - S01E01 - Pilot.mkv'], subs, indexSubsFolders(subs));
    expect(matches.map((m) => [m.path.split('/').pop(), m.tags.language])).toEqual([
      ['Show.S01E01.720p.HDTV.x264-GRP.de.srt', 'de'],
      ['English.srt', 'en'],
      ['Show.S01E01.it.srt', 'it'],
    ]);

    // Date-based shows compare the air date; a season-relative video ("02 - Name") compares episode numbers.
    const daily = new Map([['/m/Daily/Season 2024', ['Daily 2024-01-16.en.srt', 'Daily 2024-01-15.es.srt']]]);
    expect(
      matchSidecarSubtitles('/m/Daily/Season 2024', ['Daily 2024-01-15.mkv'], daily, indexSubsFolders(daily)).map((m) => m.tags.language),
    ).toEqual(['es']);
    const relative = new Map([['/m/S/Season 1', ['S - S01E02.en.srt', 'S - S01E03.fr.srt']]]);
    expect(
      matchSidecarSubtitles('/m/S/Season 1', ['02 - Name.mkv'], relative, indexSubsFolders(relative)).map((m) => m.tags.language),
    ).toEqual(['en']);
    // Movies are unaffected: a release-named subtitle still attaches to the folder's only video.
    const movie = new Map([['/m/2012 (2009)', ['2012.2009.1080p.BluRay.x264-GRP.en.srt']]]);
    expect(matchSidecarSubtitles('/m/2012 (2009)', ['2012 (2009).mkv'], movie, indexSubsFolders(movie))).toHaveLength(1);
  });

  it('supports Subs/<video name>/ folders (season packs)', () => {
    const dir = '/m/Show/Season 01';
    const subs = new Map([[`${dir}/Subs/Show.S01E02`, ['2_English.srt', '3_Spanish.srt']]]);
    const matches = matchSidecarSubtitles(dir, ['Show.S01E01.mkv', 'Show.S01E02.mkv'], subs, indexSubsFolders(subs));
    expect(matches.map((m) => [m.videoName, m.tags.language])).toEqual([
      ['Show.S01E02.mkv', 'en'],
      ['Show.S01E02.mkv', 'es'],
    ]);
  });
});
