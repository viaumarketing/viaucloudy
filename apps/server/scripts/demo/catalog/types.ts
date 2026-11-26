/**
 * Shape of the fictional demo catalog. Everything here is original: titles, people, synopses and artwork are
 * invented for ViauCloudy demos and are not taken from any real production.
 */

/** Abstract shapes drawn on generated artwork (see ../artwork/motifs.ts). */
export type ArtMotif = 'orbs' | 'waves' | 'peaks' | 'rings' | 'rays' | 'grid' | 'moon' | 'kites' | 'leaves' | 'stars';

/** Colors (hex) used for artwork and the generated video's gradient. */
export interface Palette {
  /** Darkest color (canvas). */
  base: string;
  /** Main gradient stops. */
  from: string;
  to: string;
  /** Highlight shapes and logo accents. */
  accent: string;
}

/** lavfi video source the clip is drawn on. */
export type VideoPattern = 'gradients' | 'testsrc2' | 'smptehdbars';

/** How a clip is encoded; chosen to exercise the playback decisions (direct play / remux / transcode). */
export interface MediaSpec {
  container: 'mp4' | 'mkv';
  video: 'h264' | 'hevc';
  width: number;
  height: number;
  durationSec: number;
  /** One stereo track per entry (ISO 639-2, e.g. `eng`, `spa`); the first is the default. */
  audio: string[];
  /** Audio codec of every track. Default `aac`. */
  audioCodec?: 'aac' | 'ac3';
  /** Embedded text subtitle tracks (ISO 639-2). */
  embeddedSubtitles?: string[];
  /** Sidecar `.srt` files next to the video: language tag as written in the file name (`en`, `es`) + flags. */
  sidecarSubtitles?: Array<{ tag: string; forced?: boolean; sdh?: boolean }>;
  pattern?: VideoPattern;
}

export type CreditRole = 'cast' | 'director' | 'creator' | 'writer' | 'producer';

export interface DemoCredit {
  /** Key into the people list. */
  person: string;
  role: CreditRole;
  character?: string;
}

export interface DemoPerson {
  key: string;
  name: string;
}

interface DemoTitleBase {
  /** Stable identifier (image keys, logs). */
  slug: string;
  title: string;
  year: number;
  /** ISO date of the (first) release. */
  releaseDate: string;
  tagline: string;
  overview: string;
  genres: string[];
  /** US certification (MPA for movies, TV Parental Guidelines for shows) → maturity level. */
  contentRating: string;
  originalLanguage: string;
  originalTitle?: string;
  countries: string[];
  studios: string[];
  popularity: number;
  voteAverage: number;
  voteCount: number;
  palette: Palette;
  motif: ArtMotif;
  credits: DemoCredit[];
  /** When the title "arrived" on the server, in days before the seed ran (drives New Releases / badges). */
  addedDaysAgo: number;
}

export interface DemoMovie extends DemoTitleBase {
  runtimeMinutes: number;
  media: MediaSpec;
}

export interface DemoEpisode {
  name: string;
  overview: string;
  runtimeMinutes: number;
}

export interface DemoSeason {
  number: number;
  overview: string;
  airDate: string;
  episodes: DemoEpisode[];
}

export interface DemoShow extends DemoTitleBase {
  status: 'Returning Series' | 'Ended';
  endDate?: string;
  seasons: DemoSeason[];
  /** Every episode file is encoded like this. */
  media: MediaSpec;
  /** Intro / credits markers relative to each episode file (seconds). */
  markers: { introStartSec: number; introEndSec: number; creditsBeforeEndSec: number };
  /** Days since the newest episode file arrived (drives the "New Episodes" badge/row). */
  newEpisodesDaysAgo?: number;
  /** An announced episode without a file, airing `inDays` after the seed ran ("Coming This Week"). */
  upcoming?: { season: number; episode: number; name: string; overview: string; inDays: number };
}

export interface DemoCollection {
  name: string;
  description: string;
  /** Title slugs in display order. */
  titles: string[];
}

export interface DemoCatalog {
  people: DemoPerson[];
  movies: DemoMovie[];
  shows: DemoShow[];
  collections: DemoCollection[];
}
