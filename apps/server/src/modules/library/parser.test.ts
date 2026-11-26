import { describe, expect, it } from 'vitest';
import { detectLanguage, normalizeLanguageTag } from './languages';
import {
  cleanTitle,
  extractProviderIds,
  fileExt,
  fileStem,
  isIgnoredDirName,
  isIgnoredFileName,
  isSubtitleFile,
  isVideoFile,
  parseEpisodeName,
  parseMovieName,
  parseSeasonFolder,
  parseShowName,
  parseSubtitleTokens,
  sidecarTokens,
  sortTitle,
  splitPartSuffix,
} from './parser';

/** Fixed "current year" so the tests do not depend on the clock. */
const opts = { maxYear: 2028 };

type MovieCase = [
  input: string,
  expected: { title: string; year: number | null; edition?: string | null; part?: number | null; tmdbId?: number; tvdbId?: number; imdbId?: string; resolution?: string | null; source?: string | null },
];

const MOVIES: MovieCase[] = [
  // Plex/Jellyfin canonical
  ['Inception (2010)', { title: 'Inception', year: 2010 }],
  ['Inception [2010]', { title: 'Inception', year: 2010 }],
  ['The Matrix (1999)', { title: 'The Matrix', year: 1999 }],
  ['Amélie (2001)', { title: 'Amélie', year: 2001 }],
  ['Fast & Furious 6 (2013)', { title: 'Fast & Furious 6', year: 2013 }],
  ['Mr. Nobody (2009)', { title: 'Mr. Nobody', year: 2009 }],
  ['(500) Days of Summer (2009)', { title: '(500) Days of Summer', year: 2009 }],
  ['[REC] (2007)', { title: '[REC]', year: 2007 }],
  ['Kill Bill Vol. 1 (2003)', { title: 'Kill Bill Vol. 1', year: 2003 }],
  ['Harry Potter and the Deathly Hallows - Part 1 (2010)', { title: 'Harry Potter and the Deathly Hallows - Part 1', year: 2010, part: null }],
  // Titles that contain (or are) years
  ['Blade Runner 2049 (2017)', { title: 'Blade Runner 2049', year: 2017 }],
  ['1917 (2019)', { title: '1917', year: 2019 }],
  ['2001 A Space Odyssey (1968)', { title: '2001 A Space Odyssey', year: 1968 }],
  ['1984 (1984)', { title: '1984', year: 1984 }],
  ['2012 (2009)', { title: '2012', year: 2009 }],
  ['Blade.Runner.2049.2017.2160p.UHD.BluRay.x265-TERMiNAL', { title: 'Blade Runner 2049', year: 2017, resolution: '2160p', source: 'BluRay' }],
  ['1917.2019.1080p.WEB-DL.DD5.1.H264-FGT', { title: '1917', year: 2019, resolution: '1080p', source: 'WEB-DL' }],
  ['2012.2009.720p.BluRay.x264-SiNNERS', { title: '2012', year: 2009, resolution: '720p' }],
  ['2001.A.Space.Odyssey.1968.1080p.BluRay.x264', { title: '2001 A Space Odyssey', year: 1968 }],
  ['Blade.Runner.2049.1080p.BluRay.x264', { title: 'Blade Runner 2049', year: null }],
  ['1917.1080p.BluRay', { title: '1917', year: null }],
  // Scene names
  ['Inception.2010.1080p.BluRay.x264-GROUP', { title: 'Inception', year: 2010, resolution: '1080p', source: 'BluRay' }],
  ['the.dark.knight.2008.720p.bluray.x264-sinners', { title: 'the dark knight', year: 2008 }],
  ['Movie_Title_2015_720p_WEBRip', { title: 'Movie Title', year: 2015, source: 'WEBRip' }],
  ['S.W.A.T.2003.1080p.BluRay', { title: 'S.W.A.T.', year: 2003 }],
  ['A.Quiet.Place.2018.2160p.WEB-DL', { title: 'A Quiet Place', year: 2018 }],
  ['The Dark Knight (2008) [1080p] [BluRay] [YTS.MX]', { title: 'The Dark Knight', year: 2008, resolution: '1080p' }],
  ['www.Torrenting.com - Inception.2010.1080p', { title: 'Inception', year: 2010 }],
  ['[YTS] The Matrix 1999 1080p', { title: 'The Matrix', year: 1999 }],
  ['Parasite.2019.KOREAN.1080p.BluRay.x264.DTS-FGT', { title: 'Parasite', year: 2019 }],
  ['Spider-Man.No.Way.Home.2021.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX', { title: 'Spider-Man No Way Home', year: 2021, resolution: '2160p' }],
  ['Movie Title', { title: 'Movie Title', year: null }],
  ['Movie.Title.1080p.WEB-DL', { title: 'Movie Title', year: null }],
  // Provider tags
  ['Inception (2010) {tmdb-27205}', { title: 'Inception', year: 2010, tmdbId: 27205 }],
  ['Inception (2010) [tmdbid-27205]', { title: 'Inception', year: 2010, tmdbId: 27205 }],
  ['Inception (2010) [tmdbid=27205]', { title: 'Inception', year: 2010, tmdbId: 27205 }],
  ['Inception (2010) {imdb-tt1375666}', { title: 'Inception', year: 2010, imdbId: 'tt1375666' }],
  ['Inception (2010) [imdbid-tt1375666]', { title: 'Inception', year: 2010, imdbId: 'tt1375666' }],
  ['Inception (2010) [tt1375666]', { title: 'Inception', year: 2010, imdbId: 'tt1375666' }],
  ['Inception (2010) {tmdb-27205} {imdb-tt1375666}', { title: 'Inception', year: 2010, tmdbId: 27205, imdbId: 'tt1375666' }],
  ['Some Doc (2015) {tvdb-12345}', { title: 'Some Doc', year: 2015, tvdbId: 12345 }],
  // Editions
  ['Aliens (1986) {edition-Special Edition}', { title: 'Aliens', year: 1986, edition: 'Special Edition' }],
  ["Terminator 2 (1991) {edition-Extended Director's Cut}", { title: 'Terminator 2', year: 1991, edition: "Extended Director's Cut" }],
  ['Blade Runner (1982) - Final Cut', { title: 'Blade Runner', year: 1982, edition: 'Final Cut' }],
  ["Kingdom of Heaven (2005) - Director's Cut", { title: 'Kingdom of Heaven', year: 2005, edition: "Director's Cut" }],
  ['Aliens.1986.Special.Edition.1080p.BluRay', { title: 'Aliens', year: 1986, edition: 'Special Edition' }],
  ['The.Lord.of.the.Rings.The.Fellowship.of.the.Ring.2001.EXTENDED.1080p.BluRay.x264', { title: 'The Lord of the Rings The Fellowship of the Ring', year: 2001, edition: 'Extended' }],
  ['The.Matrix.1999.REMASTERED.1080p.BluRay', { title: 'The Matrix', year: 1999, edition: 'Remastered' }],
  ['Avatar.The.Way.of.Water.2022.IMAX.2160p.WEB-DL', { title: 'Avatar The Way of Water', year: 2022, edition: 'IMAX' }],
  ['Apocalypse Now (1979) Redux', { title: 'Apocalypse Now', year: 1979, edition: 'Redux' }],
  ['Movie.2010.Directors.Cut.720p', { title: 'Movie', year: 2010, edition: "Director's Cut" }],
  ['Movie - Directors Cut', { title: 'Movie', year: null, edition: "Director's Cut" }],
  ['The Final Cut (2004)', { title: 'The Final Cut', year: 2004, edition: null }],
  ['Watchmen.2009.Ultimate.Cut.1080p', { title: 'Watchmen', year: 2009, edition: 'Ultimate Cut' }],
  ['Some.Movie.2008.UNRATED.720p', { title: 'Some Movie', year: 2008, edition: 'Unrated' }],
  ['Metropolis (1927) - Restored', { title: 'Metropolis', year: 1927, edition: 'Restored' }],
  ['Movie (2001) - 25th Anniversary Edition', { title: 'Movie', year: 2001, edition: '25th Anniversary Edition' }],
  // Multi-part
  ['Kill Bill (2003) - part1', { title: 'Kill Bill', year: 2003, part: 1 }],
  ['Kill Bill (2003) - part 2', { title: 'Kill Bill', year: 2003, part: 2 }],
  ['Movie.2010.cd1', { title: 'Movie', year: 2010, part: 1 }],
  ['Movie (2010) - CD2', { title: 'Movie', year: 2010, part: 2 }],
  ['Movie (2010) disc1', { title: 'Movie', year: 2010, part: 1 }],
  ['Movie (2010) - pt3', { title: 'Movie', year: 2010, part: 3 }],
  ['The Movie Part 2', { title: 'The Movie Part 2', year: null, part: null }],
];

describe('parseMovieName', () => {
  it.each(MOVIES)('%s', (input, expected) => {
    const r = parseMovieName(input, opts);
    expect(r.title).toBe(expected.title);
    expect(r.year).toBe(expected.year);
    if ('edition' in expected) expect(r.edition).toBe(expected.edition);
    if ('part' in expected) expect(r.part).toBe(expected.part);
    expect(r.ids.tmdbId).toBe(expected.tmdbId ?? null);
    expect(r.ids.tvdbId).toBe(expected.tvdbId ?? null);
    expect(r.ids.imdbId).toBe(expected.imdbId ?? null);
    if ('resolution' in expected) expect(r.resolution).toBe(expected.resolution);
    if ('source' in expected) expect(r.source).toBe(expected.source);
  });

  it('ignores implausible years (future / too old)', () => {
    expect(parseMovieName('Movie (2099)', opts)).toMatchObject({ title: 'Movie (2099)', year: null });
    expect(parseMovieName('Space 1999 (1975)', opts)).toMatchObject({ title: 'Space 1999', year: 1975 });
  });
});

type EpisodeCase = [
  input: string,
  expected: {
    season: number | null;
    episodes: number[];
    show?: string | null;
    name?: string | null;
    airDate?: string;
    absolute?: number;
    showYear?: number;
  },
];

const EPISODES: EpisodeCase[] = [
  ["Breaking Bad - S01E02 - Cat's in the Bag", { season: 1, episodes: [2], show: 'Breaking Bad', name: "Cat's in the Bag" }],
  ['Breaking Bad (2008) - S01E01 - Pilot', { season: 1, episodes: [1], show: 'Breaking Bad', showYear: 2008, name: 'Pilot' }],
  ['show.s01e02.720p.hdtv.x264-grp', { season: 1, episodes: [2], show: 'show', name: null }],
  ['Show.Name.S02E10.The.Name.1080p.WEB-DL.DD5.1.H.264-NTb', { season: 2, episodes: [10], show: 'Show Name', name: 'The Name' }],
  ['Show - S01E02E03 - Name', { season: 1, episodes: [2, 3], show: 'Show', name: 'Name' }],
  ['Show - S01E02-E03 - Name', { season: 1, episodes: [2, 3], show: 'Show', name: 'Name' }],
  ['Show.S01E01-03.1080p', { season: 1, episodes: [1, 2, 3] }],
  ['Show.S01E01-E03.1080p', { season: 1, episodes: [1, 2, 3] }],
  ['Show S01 E02', { season: 1, episodes: [2], show: 'Show' }],
  ['Show.s01.e02.name', { season: 1, episodes: [2], name: 'name' }],
  ['S01E05', { season: 1, episodes: [5], show: null }],
  ['Show - S00E01 - Special', { season: 0, episodes: [1], name: 'Special' }],
  ['Show.S2024E05.720p', { season: 2024, episodes: [5] }],
  ['Show.S01E02.PROPER.720p.WEB', { season: 1, episodes: [2], name: null }],
  ['Show - S03E04 - Episode Name [1080p]', { season: 3, episodes: [4], name: 'Episode Name' }],
  ['Marvels.Agents.of.S.H.I.E.L.D.S01E01.720p', { season: 1, episodes: [1], show: 'Marvels Agents of S.H.I.E.L.D.' }],
  ['Doctor.Who.2005.S01E01.Rose.1080p', { season: 1, episodes: [1], show: 'Doctor Who', showYear: 2005, name: 'Rose' }],
  ['Show 1x02 Name', { season: 1, episodes: [2], show: 'Show', name: 'Name' }],
  ['show.1x02.hdtv', { season: 1, episodes: [2] }],
  ['Show - 1x02-1x03', { season: 1, episodes: [2, 3] }],
  ['Show - 10x05x06', { season: 10, episodes: [5, 6] }],
  ['Season 1 Episode 2', { season: 1, episodes: [2] }],
  ['The Daily Show 2024-01-15', { season: 2024, episodes: [], show: 'The Daily Show', airDate: '2024-01-15' }],
  ['The.Daily.Show.2024.01.15.Guest.Name.720p', { season: 2024, episodes: [], airDate: '2024-01-15', name: 'Guest Name' }],
  ['The Daily Show 15.01.2024 Guest', { season: 2024, episodes: [], airDate: '2024-01-15', name: 'Guest' }],
  ['02 - Name', { season: null, episodes: [2], show: null, name: 'Name' }],
  ['02. The Episode', { season: null, episodes: [2], name: 'The Episode' }],
  ['05', { season: null, episodes: [5] }],
  ['Episode 5', { season: null, episodes: [5] }],
  ['E03 - Title', { season: null, episodes: [3], name: 'Title' }],
  ['Ep.07.Some.Name', { season: null, episodes: [7], name: 'Some Name' }],
  ['[SubsPlease] One Piece - 1071 (1080p) [ABCD1234]', { season: null, episodes: [1071], show: 'One Piece', absolute: 1071 }],
  ['[Erai-raws] Frieren - 05v2 [1080p]', { season: null, episodes: [5], show: 'Frieren', absolute: 5 }],
];

describe('parseEpisodeName', () => {
  it.each(EPISODES)('%s', (input, expected) => {
    const r = parseEpisodeName(input, opts);
    expect(r).not.toBeNull();
    expect(r!.seasonNumber).toBe(expected.season);
    expect(r!.episodeNumbers).toEqual(expected.episodes);
    if ('show' in expected) expect(r!.showTitle).toBe(expected.show);
    if ('name' in expected) expect(r!.episodeName).toBe(expected.name);
    if (expected.airDate) expect(r!.airDate).toBe(expected.airDate);
    if (expected.absolute !== undefined) expect(r!.absoluteNumber).toBe(expected.absolute);
    if (expected.showYear !== undefined) expect(r!.showYear).toBe(expected.showYear);
  });

  it.each([
    'Some Random Video',
    'Show.Name.1080p.BluRay.x264', // resolution is not an episode
    'Movie 1920x1080 sample text',
    'Show 2024-02-30', // invalid date
  ])('finds no episode in %s', (input) => {
    expect(parseEpisodeName(input, opts)).toBeNull();
  });

  it('reads provider ids from episode names', () => {
    expect(parseEpisodeName('Show {tvdb-81189} - S01E01', opts)!.ids.tvdbId).toBe(81189);
  });
});

describe('parseShowName', () => {
  it.each([
    ['Breaking Bad (2008) {tvdb-81189}', { title: 'Breaking Bad', year: 2008, tvdbId: 81189, isReleaseName: false }],
    ['Breaking Bad [tvdbid-81189]', { title: 'Breaking Bad', year: null, tvdbId: 81189, isReleaseName: false }],
    ['Doctor Who (2005)', { title: 'Doctor Who', year: 2005, isReleaseName: false }],
    ['The Office (US)', { title: 'The Office (US)', year: null, isReleaseName: false }],
    ['Doctor.Who.2005.S01.1080p.BluRay-GRP', { title: 'Doctor Who', year: 2005, isReleaseName: true }],
    ['Show.Name.S02.1080p.WEB-DL', { title: 'Show Name', year: null, isReleaseName: true }],
    ['Show Name Season 3 1080p', { title: 'Show Name', year: null, isReleaseName: true }],
    ['[SubsPlease] Frieren', { title: 'Frieren', year: null, isReleaseName: false }],
    ['1883 (2021)', { title: '1883', year: 2021, isReleaseName: false }],
    ['The 100', { title: 'The 100', year: null, isReleaseName: false }],
  ] as const)('%s', (input, expected) => {
    const r = parseShowName(input, opts);
    expect(r.title).toBe(expected.title);
    expect(r.year).toBe(expected.year);
    expect(r.isReleaseName).toBe(expected.isReleaseName);
    if ('tvdbId' in expected) expect(r.ids.tvdbId).toBe(expected.tvdbId);
  });
});

describe('parseSeasonFolder', () => {
  it.each([
    ['Season 01', 1],
    ['Season 1', 1],
    ['season 12', 12],
    ['Season 1 (2008)', 1],
    ['Season.02', 2],
    ['S02', 2],
    ['s3', 3],
    ['Season 00', 0],
    ['Specials', 0],
    ['Special', 0],
    ['Staffel 3', 3],
    ['Saison 4', 4],
    ['Temporada 2', 2],
    ['Series 5', 5],
    ['Show.S03.1080p.BluRay-GRP', 3],
    ['Show Name Season 2 1080p', 2],
    ['Extras', null],
    ['Show.S01E01.720p', null],
    ['Random Folder', null],
  ] as const)('%s → %s', (input, expected) => {
    expect(parseSeasonFolder(input)).toBe(expected);
  });
});

describe('file classification', () => {
  it.each(['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'ts', 'm2ts', 'mts', 'webm', 'mpg', 'mpeg', 'flv', 'ogv', '3gp', 'vob', 'divx'])(
    'recognises .%s as video',
    (ext) => {
      expect(isVideoFile(`Movie.${ext}`)).toBe(true);
      expect(isVideoFile(`Movie.${ext.toUpperCase()}`)).toBe(true);
    },
  );

  it('rejects non-video files', () => {
    for (const n of ['poster.jpg', 'movie.nfo', 'movie.srt', 'readme.txt', 'noext', 'movie.mkv.part']) expect(isVideoFile(n)).toBe(false);
    expect(isSubtitleFile('Movie.en.srt')).toBe(true);
    expect(isSubtitleFile('Movie.ASS')).toBe(true);
    expect(isSubtitleFile('Movie.sub')).toBe(false);
  });

  it.each([
    'Sample', 'samples', 'Extras', 'Featurettes', 'Behind The Scenes', 'Behind.The.Scenes', 'Deleted Scenes',
    'Interviews', 'Trailers', '@eaDir', '#recycle', '.@__thumb', '.hidden', '$RECYCLE.BIN', 'lost+found', 'Plex Versions',
  ])('ignores folder %s', (name) => {
    expect(isIgnoredDirName(name)).toBe(true);
  });

  it.each(['Season 01', 'Specials', 'Movies', 'Inception (2010)', 'Subs', 'Extraordinary (2023)'])('keeps folder %s', (name) => {
    expect(isIgnoredDirName(name)).toBe(false);
  });

  it.each([
    'movie-sample.mkv', 'Movie.2010.1080p-sample.mkv', 'movie.sample.mkv', 'sample.mkv', 'sample-movie.2010.mkv',
    'Movie-trailer.mp4', 'Movie (2010)-trailer.mkv', 'trailer.mp4', 'Movie-featurette.mkv', 'Movie-behindthescenes.mkv',
    'Movie-deleted.mkv', 'Movie-interview.mkv', '.DS_Store', '._Movie.mkv', '.hidden.mkv', 'Thumbs.db',
  ])('ignores file %s', (name) => {
    expect(isIgnoredFileName(name)).toBe(true);
  });

  it.each(['Movie (2010).mkv', 'The Sample (2015).mkv', 'Trailer Park Boys - S01E01.mkv', 'Samples of Life (2001).mkv'])(
    'keeps file %s',
    (name) => {
      expect(isIgnoredFileName(name)).toBe(false);
    },
  );

  it('splits stems and extensions', () => {
    expect(fileStem('Movie (2010).en.srt')).toBe('Movie (2010).en');
    expect(fileExt('Movie (2010).MKV')).toBe('mkv');
    expect(fileExt('README')).toBe('');
  });
});

describe('helpers', () => {
  it('extracts provider ids and leaves the rest', () => {
    const r = extractProviderIds('Show (2008) {tvdb-81189} [imdbid-tt0903747] {tmdb-1396}');
    expect(r.ids).toEqual({ tmdbId: 1396, tvdbId: 81189, imdbId: 'tt0903747' });
    expect(r.rest.trim()).toBe('Show (2008)');
    // numeric imdb tags get the tt prefix; overflowing ids are dropped
    expect(extractProviderIds('X {imdb-0111161}').ids.imdbId).toBe('tt0111161');
    expect(extractProviderIds('X {tmdb-99999999999}').ids.tmdbId).toBeNull();
  });

  it('cleans titles and builds sort keys', () => {
    expect(cleanTitle('The.Lord.of.the.Rings.')).toBe('The Lord of the Rings');
    expect(cleanTitle('U.S.Marshals')).toBe('U.S. Marshals');
    expect(cleanTitle('  Movie  -  ')).toBe('Movie');
    expect(sortTitle('The Matrix')).toBe('matrix');
    expect(sortTitle('A Quiet Place')).toBe('quiet place');
    expect(sortTitle('Amélie')).toBe('amelie');
    expect(sortTitle('The')).toBe('the');
  });

  it('only splits unambiguous part suffixes', () => {
    expect(splitPartSuffix('Movie (2010) - part1')).toEqual({ rest: 'Movie (2010)', part: 1 });
    expect(splitPartSuffix('Movie.cd2')).toEqual({ rest: 'Movie', part: 2 });
    expect(splitPartSuffix('The Movie Part 2')).toEqual({ rest: 'The Movie Part 2', part: null });
    expect(splitPartSuffix('Movie Part2')).toEqual({ rest: 'Movie Part2', part: null });
  });
});

describe('subtitles + languages', () => {
  it.each([
    [['en'], { language: 'en', isForced: false, isHearingImpaired: false }],
    [['eng'], { language: 'en', isForced: false, isHearingImpaired: false }],
    [['English'], { language: 'en', isForced: false, isHearingImpaired: false }],
    [['en', 'forced'], { language: 'en', isForced: true, isHearingImpaired: false }],
    [['en', 'sdh'], { language: 'en', isForced: false, isHearingImpaired: true }],
    [['eng', 'cc'], { language: 'en', isForced: false, isHearingImpaired: true }],
    [['en', 'hi'], { language: 'en', isForced: false, isHearingImpaired: true }],
    [['spa'], { language: 'es', isForced: false, isHearingImpaired: false }],
    [['fre', 'forced'], { language: 'fr', isForced: true, isHearingImpaired: false }],
    [['pt-BR'], { language: 'pt-BR', isForced: false, isHearingImpaired: false }],
    [['pt_br'], { language: 'pt-BR', isForced: false, isHearingImpaired: false }],
    [['pob'], { language: 'pt-BR', isForced: false, isHearingImpaired: false }],
    [['zh-Hant'], { language: 'zh-Hant', isForced: false, isHearingImpaired: false }],
    [['2_English'], { language: 'en', isForced: false, isHearingImpaired: false }],
    [['English SDH'], { language: 'en', isForced: false, isHearingImpaired: true }],
    [['default', 'ger'], { language: 'de', isForced: false, isHearingImpaired: false }],
    [['something'], { language: null, isForced: false, isHearingImpaired: false }],
    [[], { language: null, isForced: false, isHearingImpaired: false }],
  ])('%j', (tokens, expected) => {
    expect(parseSubtitleTokens(tokens)).toEqual(expected);
  });

  it('splits sidecar names against the video stem', () => {
    expect(sidecarTokens('Movie (2010).en.forced.srt', 'Movie (2010)')).toEqual(['en', 'forced']);
    expect(sidecarTokens('Movie (2010).srt', 'Movie (2010)')).toEqual([]);
    expect(sidecarTokens('Other.en.srt', 'Movie (2010)')).toBeNull();
    expect(sidecarTokens('Movie (2010) 2.en.srt', 'Movie (2010)')).toBeNull();
  });

  it('normalises stream language tags', () => {
    expect(normalizeLanguageTag('eng')).toBe('en');
    expect(normalizeLanguageTag('ger')).toBe('de');
    expect(normalizeLanguageTag('deu')).toBe('de');
    expect(normalizeLanguageTag('und')).toBeNull();
    expect(normalizeLanguageTag('')).toBeNull();
    expect(normalizeLanguageTag('fil')).toBe('fil');
    expect(normalizeLanguageTag('xyz')).toBe('xyz');
    expect(normalizeLanguageTag('not a code')).toBeNull();
    expect(detectLanguage('srt')).toBeNull();
    expect(detectLanguage('Español')).toBe('es');
    expect(detectLanguage('es-419')).toBe('es-419');
  });
});
