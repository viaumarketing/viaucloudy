import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ClientCapabilitiesInput } from '@viaucloudy/contracts';
import { createSampleVideo, type SampleVideoOptions } from '../../../test/media';
import type { TestContext } from '../../../test/helpers';
import { episodes, externalSubtitles, libraries, mediaFiles, seasons, titles, type AudioStreamInfo, type SubtitleStreamInfo } from '../../db/schema';

/** Test-only helpers for the playback module: real sample media + rows seeded directly (no scanner). */

const run = promisify(execFile);

export const BROWSER_CAPS: ClientCapabilitiesInput = {
  platform: 'web',
  containers: ['mp4'],
  videoCodecs: ['h264'],
  audioCodecs: ['aac', 'mp3', 'opus'],
  maxResolution: { width: 1920, height: 1080 },
  hdr: [],
  supportsHls: true,
  supportsDirectPlay: true,
};

/** A browser that cannot direct play anything → always HLS. */
export const HLS_ONLY_CAPS: ClientCapabilitiesInput = { ...BROWSER_CAPS, containers: [], supportsDirectPlay: false };

type MediaFileInsert = typeof mediaFiles.$inferInsert;

interface FfprobeJson {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: Array<{
    index: number;
    codec_type?: string;
    codec_name?: string;
    profile?: string;
    width?: number;
    height?: number;
    pix_fmt?: string;
    avg_frame_rate?: string;
    channels?: number;
    channel_layout?: string;
    bit_rate?: string;
    disposition?: Record<string, number>;
    tags?: Record<string, string>;
  }>;
}

const TEXT_CODECS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const LANG: Record<string, string> = { eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de' };

/** ffprobe → media_files columns (a compact version of the library scanner's mapping). */
export async function probeMedia(file: string): Promise<Omit<MediaFileInsert, 'libraryId' | 'path'>> {
  const { stdout } = await run(process.env.FFPROBE_PATH ?? 'ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]);
  const out = JSON.parse(stdout) as FfprobeJson;
  const streams = out.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video')!;
  const [num, den] = (v.avg_frame_rate ?? '0/1').split('/').map(Number);
  const st = await stat(file);
  const audioStreams: AudioStreamInfo[] = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name ?? 'unknown',
      language: LANG[s.tags?.language ?? ''] ?? s.tags?.language ?? null,
      title: s.tags?.title ?? null,
      channels: s.channels ?? 2,
      channelLayout: s.channel_layout ?? null,
      bitrate: s.bit_rate ? Number(s.bit_rate) : null,
      isDefault: s.disposition?.default === 1,
    }));
  const subtitleStreams: SubtitleStreamInfo[] = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name ?? 'unknown',
      language: LANG[s.tags?.language ?? ''] ?? s.tags?.language ?? null,
      title: s.tags?.title ?? null,
      isDefault: s.disposition?.default === 1,
      isForced: s.disposition?.forced === 1,
      isHearingImpaired: s.disposition?.hearing_impaired === 1,
      isText: TEXT_CODECS.has(s.codec_name ?? ''),
    }));
  return {
    sizeBytes: st.size,
    mtimeMs: Math.floor(st.mtimeMs),
    container: out.format?.format_name ?? null,
    durationMs: out.format?.duration ? Math.round(Number(out.format.duration) * 1000) : null,
    bitrate: out.format?.bit_rate ? Number(out.format.bit_rate) : null,
    videoCodec: v.codec_name ?? null,
    videoProfile: v.profile ?? null,
    videoBitDepth: /10le$/.test(v.pix_fmt ?? '') ? 10 : 8,
    width: v.width ?? null,
    height: v.height ?? null,
    frameRate: num && den ? Math.round((num / den) * 1000) / 1000 : null,
    hdr: 'sdr',
    audioStreams,
    subtitleStreams,
    matchStatus: 'matched',
  };
}

const sampleCache = new Map<string, Promise<string>>();

/** Generates (once per process) a sample video in the context's media root and returns its path. */
export function sampleVideo(t: TestContext, name: string, opts: SampleVideoOptions = {}): Promise<string> {
  const file = path.join(t.config.mediaRoots[0]!, 'samples', name);
  let p = sampleCache.get(file);
  if (!p) {
    p = createSampleVideo(file, { durationSec: 12, width: 640, height: 360, ...opts });
    sampleCache.set(file, p);
  }
  return p;
}

export async function seedLibrary(t: TestContext, type: 'movies' | 'shows', values: Partial<typeof libraries.$inferInsert> = {}) {
  const root = path.join(t.config.mediaRoots[0]!, type);
  await mkdir(root, { recursive: true });
  const [lib] = await t.db
    .insert(libraries)
    .values({ name: type === 'movies' ? 'Movies' : 'Shows', type, paths: [root], metadataProvider: type === 'movies' ? 'tmdb' : 'tvdb', ...values })
    .returning();
  return lib!;
}

let titleSeq = 0;

/** A movie title with one media file per given path (probed with ffprobe unless `media` overrides). */
export async function seedMovie(
  t: TestContext,
  opts: {
    libraryId: string;
    /**
     * Each existing file is hard-linked under a unique name (media_files.path is unique, samples are shared).
     * `probeFrom` probes another file (for rows whose path does not exist, e.g. missing files).
     */
    files: Array<{ path: string; media?: Partial<MediaFileInsert>; probeFrom?: string }>;
    title?: Partial<typeof titles.$inferInsert>;
  },
) {
  const n = ++titleSeq;
  const [title] = await t.db
    .insert(titles)
    .values({
      libraryId: opts.libraryId,
      type: 'movie',
      title: `Movie ${n}`,
      sortTitle: `movie ${n}`,
      maturityLevel: 13,
      folderPath: `/movies/movie-${n}`,
      logoKey: 'logo-key',
      backdropKey: 'backdrop-key',
      runtimeMinutes: 1,
      ...opts.title,
    })
    .returning();
  const files = [];
  for (const [i, f] of opts.files.entries()) {
    const probed = await probeMedia(f.probeFrom ?? f.path);
    const filePath = f.probeFrom ? f.path : await linkCopy(f.path, `m${n}-${i}`);
    const [row] = await t.db
      .insert(mediaFiles)
      .values({ ...probed, libraryId: opts.libraryId, titleId: title!.id, path: filePath, ...f.media })
      .returning();
    files.push(row!);
  }
  return { title: title!, files };
}

/** A show with episodes `S1E1..` each backed by `file` (or no file when `file: null`). */
export async function seedShow(
  t: TestContext,
  opts: {
    libraryId: string;
    episodes: Array<{ season: number; episode: number; file: string | null; markers?: { introStartMs?: number; introEndMs?: number; creditsStartMs?: number } }>;
    title?: Partial<typeof titles.$inferInsert>;
  },
) {
  const n = ++titleSeq;
  const [title] = await t.db
    .insert(titles)
    .values({
      libraryId: opts.libraryId,
      type: 'show',
      title: `Show ${n}`,
      sortTitle: `show ${n}`,
      maturityLevel: 13,
      folderPath: `/shows/show-${n}`,
      ...opts.title,
    })
    .returning();
  const seasonIds = new Map<number, string>();
  const eps: Array<typeof episodes.$inferSelect> = [];
  const files: Array<typeof mediaFiles.$inferSelect | null> = [];
  for (const e of opts.episodes) {
    if (!seasonIds.has(e.season)) {
      const [s] = await t.db.insert(seasons).values({ titleId: title!.id, seasonNumber: e.season, name: `Season ${e.season}` }).returning();
      seasonIds.set(e.season, s!.id);
    }
    const [ep] = await t.db
      .insert(episodes)
      .values({
        titleId: title!.id,
        seasonId: seasonIds.get(e.season)!,
        seasonNumber: e.season,
        episodeNumber: e.episode,
        name: `Episode ${e.episode}`,
        runtimeMinutes: 1,
        stillKey: `still-${e.season}-${e.episode}`,
        ...e.markers,
      })
      .returning();
    eps.push(ep!);
    if (e.file) {
      // Episodes may share one sample on disk; media_files.path is unique, so each gets its own hard link.
      const probed = await probeMedia(e.file);
      const [mf] = await t.db
        .insert(mediaFiles)
        .values({ ...probed, libraryId: opts.libraryId, titleId: title!.id, episodeId: ep!.id, path: await linkCopy(e.file, `s${e.season}e${e.episode}-${n}`) })
        .returning();
      files.push(mf!);
    } else files.push(null);
  }
  return { title: title!, episodes: eps, files };
}

/** Hard-links `file` under a unique name next to it (media_files.path is unique per row). */
async function linkCopy(file: string, suffix: string): Promise<string> {
  const { link } = await import('node:fs/promises');
  const ext = path.extname(file);
  const target = path.join(path.dirname(file), `${path.basename(file, ext)}.${suffix}${ext}`);
  try {
    await link(file, target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
  return target;
}

export async function seedExternalSubtitle(t: TestContext, mediaFileId: string, file: string, values: Partial<typeof externalSubtitles.$inferInsert> = {}) {
  const [row] = await t.db
    .insert(externalSubtitles)
    .values({ mediaFileId, path: file, format: path.extname(file).slice(1), language: 'en', ...values })
    .returning();
  return row!;
}

/** ffprobe of an HLS segment: stream codecs + start times. */
/** `videoEnd`: where the video stream ends (its start plus its duration), i.e. where the next segment should start. */
export async function probeSegment(file: string): Promise<{ codecs: string[]; videoStart: number; videoEnd: number; formatName: string; duration: number }> {
  const { stdout } = await run(process.env.FFPROBE_PATH ?? 'ffprobe', [
    '-v', 'error', '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,start_time,duration', '-of', 'json', file,
  ]);
  const j = JSON.parse(stdout) as {
    format: { format_name: string; duration: string };
    streams: Array<{ codec_type: string; codec_name: string; start_time: string; duration?: string }>;
  };
  const v = j.streams.find((s) => s.codec_type === 'video');
  return {
    codecs: j.streams.map((s) => s.codec_name),
    videoStart: Number(v?.start_time ?? NaN),
    videoEnd: Number(v?.start_time ?? NaN) + Number(v?.duration ?? NaN),
    formatName: j.format.format_name,
    duration: Number(j.format.duration),
  };
}

export interface FakeVaapiFfmpeg {
  /** Use as `ffmpegPath`. */
  path: string;
  /** Every invocation's original arguments, one line each. */
  log: string;
  /** While this file exists, jobs using the "GPU" fail at once (like a VAAPI device that cannot be opened). */
  failMarker: string;
}

/**
 * A stand-in for an ffmpeg with a working VAAPI GPU, for tests on machines without one: hardware decode options
 * are dropped, `scale_vaapi` becomes `scale`, and `hevc_vaapi` / `h264_vaapi` become libx265 / libx264. The
 * wrapper `exec`s ffmpeg, so killing it kills the encoder. `realtime` adds `-re` (one segment per segment length).
 */
export async function fakeVaapiFfmpeg(dir: string, opts: { realtime?: boolean } = {}): Promise<FakeVaapiFfmpeg> {
  const { writeFile, chmod } = await import('node:fs/promises');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, 'ffmpeg-fake-vaapi.sh');
  const log = path.join(dir, 'ffmpeg-fake-vaapi.log');
  const failMarker = path.join(dir, 'gpu-broken');
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const script = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> ${q(log)}
hw=0
for a in "$@"; do case $a in *_vaapi|scale_vaapi=*) hw=1 ;; esac; done
if [[ $hw == 1 && -e ${q(failMarker)} ]]; then echo 'Failed to initialise VAAPI connection: -1 (unknown libva error).' >&2; exit 1; fi
out=()
while (($#)); do
  case $1 in
    -hwaccel|-hwaccel_device|-hwaccel_output_format|-init_hw_device|-filter_hw_device) shift 2; continue ;;
    -vf)
      if [[ $2 == scale_vaapi=* ]]; then
        v=\${2#scale_vaapi=w=}; w=\${v%%:*}; v=\${v#*:h=}; h=\${v%%:*}
        out+=(-vf "scale=$w:$h,format=yuv420p"); shift 2; continue
      fi ;;
    -c:v)
      case $2 in
        hevc_vaapi) out+=(-c:v libx265 -preset ultrafast -x265-params log-level=error); shift 2; continue ;;
        h264_vaapi) out+=(-c:v libx264 -preset ultrafast); shift 2; continue ;;
      esac ;;
  esac
  out+=("$1"); shift
done
${opts.realtime ? `if [[ $hw == 1 ]]; then out=(-re "\${out[@]}"); fi\n` : ''}exec ${q(process.env.FFMPEG_PATH ?? 'ffmpeg')} "\${out[@]}"
`;
  await writeFile(file, script);
  await chmod(file, 0o755);
  return { path: file, log, failMarker };
}

/** Writes the fMP4 init segment followed by media segments into one file (what a player feeds its decoder). */
export async function joinFmp4(out: string, init: Buffer, ...segments: Buffer[]): Promise<string> {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(out, Buffer.concat([init, ...segments]));
  return out;
}
