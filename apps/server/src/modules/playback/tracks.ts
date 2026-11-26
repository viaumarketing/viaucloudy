import type { PlaybackAudioTrack, SubtitleSelection } from '@viaucloudy/contracts';
import type { AudioStreamInfo, SubtitleStreamInfo } from '../../db/schema';
import { errors } from '../../lib/errors';
import { defaultAudioStream, type SubtitleChoice } from './decision';

/** Track listing + selection (pure): labels, audio/subtitle defaults from profile preferences. */

export interface ExternalSubtitleRow {
  id: string;
  path: string;
  format: string;
  language: string | null;
  isForced: boolean;
  isHearingImpaired: boolean;
}

/** A subtitle track as offered to the client (before URLs are attached). */
export interface SubtitleTrackInfo {
  id: string;
  kind: 'embedded' | 'external';
  language: string | null;
  label: string;
  isForced: boolean;
  isHearingImpaired: boolean;
  isText: boolean;
  /** Embedded: ffprobe stream info. */
  stream?: SubtitleStreamInfo;
  /** External: sidecar row. */
  external?: ExternalSubtitleRow;
}

const displayNames = new Map<string, Intl.DisplayNames | null>();

/** "en" → "English" (in the profile's UI language when possible); unknown codes are returned upper-cased. */
export function languageName(code: string | null | undefined, uiLanguage = 'en'): string | null {
  if (!code) return null;
  let dn = displayNames.get(uiLanguage);
  if (dn === undefined) {
    try {
      dn = new Intl.DisplayNames([uiLanguage, 'en'], { type: 'language', fallback: 'none' });
    } catch {
      dn = null;
    }
    displayNames.set(uiLanguage, dn);
  }
  try {
    const name = dn?.of(code);
    if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    /* invalid tag */
  }
  return code.toUpperCase();
}

/** Language equality across "en" / "eng" / "en-US" spellings. */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const pa = a.toLowerCase().split(/[-_]/)[0]!;
  const pb = b.toLowerCase().split(/[-_]/)[0]!;
  if (pa === pb) return true;
  return languageName(pa, 'en') === languageName(pb, 'en') && languageName(pa, 'en') !== pa.toUpperCase();
}

const CODEC_LABELS: Record<string, string> = {
  aac: 'AAC',
  ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus',
  truehd: 'Dolby TrueHD',
  dts: 'DTS',
  flac: 'FLAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
};

function channelLabel(channels: number): string {
  if (channels <= 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels === 6) return '5.1';
  if (channels === 8) return '7.1';
  return `${channels}ch`;
}

export function audioTracks(streams: readonly AudioStreamInfo[], uiLanguage: string): PlaybackAudioTrack[] {
  return streams.map((a, i) => {
    const lang = languageName(a.language, uiLanguage) ?? `Track ${i + 1}`;
    const codec = CODEC_LABELS[a.codec.toLowerCase()] ?? a.codec.toUpperCase();
    const title = a.title && !/^(?:stereo|surround|mono|5\.1|7\.1)$/i.test(a.title) ? ` – ${a.title}` : '';
    return {
      index: a.index,
      language: a.language,
      label: `${lang}${title} (${channelLabel(a.channels)}, ${codec})`,
      codec: a.codec,
      channels: a.channels,
      isDefault: a.isDefault,
    };
  });
}

function subtitleLabel(language: string | null, uiLanguage: string, flags: { forced: boolean; sdh: boolean; title?: string | null }, n: number): string {
  let label = languageName(language, uiLanguage) ?? `Subtitles ${n}`;
  if (flags.forced) label += ' (Forced)';
  else if (flags.sdh) label += ' (SDH)';
  if (flags.title && !/forced|sdh|cc/i.test(flags.title)) label += ` – ${flags.title}`;
  return label;
}

/** Embedded tracks get ids "e<streamIndex>", sidecar files their UUID. */
export function subtitleTracks(
  streams: readonly SubtitleStreamInfo[],
  externals: readonly ExternalSubtitleRow[],
  uiLanguage: string,
): SubtitleTrackInfo[] {
  const out: SubtitleTrackInfo[] = [];
  let n = 0;
  for (const s of streams) {
    out.push({
      id: `e${s.index}`,
      kind: 'embedded',
      language: s.language,
      label: subtitleLabel(s.language, uiLanguage, { forced: s.isForced, sdh: s.isHearingImpaired, title: s.title }, ++n),
      isForced: s.isForced,
      isHearingImpaired: s.isHearingImpaired,
      isText: s.isText,
      stream: s,
    });
  }
  for (const x of externals) {
    out.push({
      id: x.id,
      kind: 'external',
      language: x.language,
      label: subtitleLabel(x.language, uiLanguage, { forced: x.isForced, sdh: x.isHearingImpaired }, ++n),
      isForced: x.isForced,
      isHearingImpaired: x.isHearingImpaired,
      isText: true,
      external: x,
    });
  }
  return out;
}

/** Audio track to play: explicit choice (validated), else the profile language, else the default track. */
export function selectAudio(
  streams: readonly AudioStreamInfo[],
  requested: number | null | undefined,
  preferredLanguage: string | null,
): AudioStreamInfo | null {
  if (requested !== undefined && requested !== null) {
    const hit = streams.find((s) => s.index === requested);
    if (!hit) throw errors.badRequest(`Unknown audio track ${requested}`);
    return hit;
  }
  if (preferredLanguage) {
    const matches = streams.filter((s) => sameLanguage(s.language, preferredLanguage));
    const pick = matches.find((s) => s.isDefault) ?? matches[0];
    if (pick) return pick;
  }
  return defaultAudioStream(streams);
}

/**
 * Subtitle track to show: explicit choice (null = off), else the profile's subtitle language (text tracks and
 * regular subtitles first), else forced subtitles in the audio language (foreign-dialogue parts).
 */
export function selectSubtitle(
  tracks: readonly SubtitleTrackInfo[],
  requested: SubtitleSelection | null | undefined,
  preferredLanguage: string | null,
  audioLanguage: string | null,
): SubtitleTrackInfo | null {
  if (requested === null) return null;
  if (requested) {
    const hit = tracks.find((t) => t.kind === requested.kind && t.id === requested.id);
    if (!hit) throw errors.badRequest(`Unknown subtitle track ${requested.kind}:${requested.id}`);
    return hit;
  }
  const rank = (t: SubtitleTrackInfo) => (t.isText ? 0 : 4) + (t.isForced ? 2 : 0) + (t.isHearingImpaired ? 1 : 0);
  if (preferredLanguage) {
    const matches = tracks.filter((t) => sameLanguage(t.language, preferredLanguage)).sort((a, b) => rank(a) - rank(b));
    if (matches[0]) return matches[0];
  }
  if (audioLanguage) {
    const forced = tracks.filter((t) => t.isForced && sameLanguage(t.language, audioLanguage)).sort((a, b) => rank(a) - rank(b));
    if (forced[0]) return forced[0];
  }
  return null;
}

export function toSubtitleChoice(track: SubtitleTrackInfo | null): SubtitleChoice {
  if (!track) return null;
  if (track.kind === 'embedded' && track.stream) return { kind: 'embedded', stream: track.stream };
  return { kind: 'external', id: track.id };
}

export const episodeLabel = (seasonNumber: number, episodeNumber: number): string => `S${seasonNumber}:E${episodeNumber}`;
