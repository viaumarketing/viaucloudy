import { execFile } from 'node:child_process';
import type { AudioStreamInfo, SubtitleStreamInfo } from '../../db/schema';
import { SAFE_INPUT_ARGS } from '../../lib/media-input';
import { normalizeLanguageTag } from './languages';

/** Media facts stored on `media_files` (subset of ffprobe's output). */
export interface ProbeResult {
  container: string | null;
  durationMs: number | null;
  bitrate: number | null;
  videoCodec: string | null;
  videoProfile: string | null;
  videoBitDepth: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  hdr: 'sdr' | 'hdr10' | 'hdr10plus' | 'dolby_vision' | 'hlg';
  audioStreams: AudioStreamInfo[];
  subtitleStreams: SubtitleStreamInfo[];
}

/** Probes a media file. Implementations throw `ProbeError` on failure. */
export interface Prober {
  probe(file: string): Promise<ProbeResult>;
}

export class ProbeError extends Error {
  override name = 'ProbeError';
}

// --- ffprobe JSON (`-show_format -show_streams -of json`) — only the fields we read ------------------------

export interface FfprobeStream {
  index: number;
  codec_name?: string;
  codec_type?: string;
  codec_tag_string?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  bits_per_raw_sample?: string;
  color_transfer?: string;
  color_primaries?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  channels?: number;
  channel_layout?: string;
  bit_rate?: string;
  duration?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string>;
  side_data_list?: Array<{ side_data_type?: string } & Record<string, unknown>>;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string; tags?: Record<string, string> };
}

/** Text subtitle codecs (convertible to WebVTT). Everything else (PGS, VobSub, DVB) is image-based. */
const TEXT_SUBTITLE_CODECS = new Set([
  'subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'ttml', 'microdvd', 'subviewer', 'subviewer1',
  'realtext', 'sami', 'mpl2', 'jacosub', 'pjs', 'vplayer', 'stl', 'eia_608',
]);

const INT32_MAX = 2_147_483_647;

function toInt(v: string | number | undefined | null): number | null {
  if (v === undefined || v === null || v === '' || v === 'N/A') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= 0 && r <= INT32_MAX ? r : null;
}

/** "24000/1001" → 23.976 (3 decimals); "0/0" → null. */
export function parseFrameRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split('/').map(Number);
  if (!num || !Number.isFinite(num)) return null;
  const v = den ? num / den : num;
  return Number.isFinite(v) && v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : null;
}

/** Matroska stores per-stream durations as tags: "00:42:13.120000000". */
function parseTagDuration(tag: string | undefined): number | null {
  const m = tag ? /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(tag.trim()) : null;
  if (!m) return null;
  return toInt((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000);
}

function bitDepth(v: FfprobeStream): number | null {
  const raw = toInt(v.bits_per_raw_sample);
  if (raw && raw >= 8 && raw <= 16) return raw;
  const m = /p(\d{2})(?:le|be)$/.exec(v.pix_fmt ?? '');
  if (m) return Number(m[1]);
  if (v.pix_fmt && /^(?:yuv|yuvj|nv12|rgb|bgr|gray)/.test(v.pix_fmt)) return 8;
  return null;
}

/** HDR flavour of a video stream. Dolby Vision wins over the HDR10 base layer it is usually paired with. */
export function detectHdr(v: FfprobeStream): ProbeResult['hdr'] {
  const sideTypes = (v.side_data_list ?? []).map((s) => String(s.side_data_type ?? '').toLowerCase());
  const tag = (v.codec_tag_string ?? '').toLowerCase();
  if (sideTypes.some((t) => t.includes('dovi configuration record')) || ['dvh1', 'dvhe', 'dva1', 'dvav'].includes(tag)) {
    return 'dolby_vision';
  }
  if (v.color_transfer === 'smpte2084') {
    const plus = sideTypes.some((t) => t.includes('hdr10+') || t.includes('smpte2094-40') || t.includes('hdr dynamic metadata'));
    return plus ? 'hdr10plus' : 'hdr10';
  }
  if (v.color_transfer === 'arib-std-b67') return 'hlg';
  return 'sdr';
}

const flag = (s: FfprobeStream, key: string): boolean => s.disposition?.[key] === 1;
const tag = (s: FfprobeStream, key: string): string | null => {
  const tags = s.tags ?? {};
  const v = tags[key] ?? tags[key.toUpperCase()];
  return v && v.trim() ? v.trim() : null;
};

/** Maps ffprobe JSON to the media_files columns. Throws ProbeError when there is no video stream. */
export function mapProbeOutput(out: FfprobeOutput): ProbeResult {
  const streams = out.streams ?? [];
  const videos = streams.filter((s) => s.codec_type === 'video');
  // Cover art in mkv/mp4 shows up as a video stream with the attached_pic disposition.
  const video = videos.find((s) => !flag(s, 'attached_pic')) ?? null;
  if (!video) throw new ProbeError('No video stream found');

  const formatDuration = out.format?.duration ? Number(out.format.duration) * 1000 : NaN;
  const durationMs =
    toInt(Number.isFinite(formatDuration) ? formatDuration : null) ??
    toInt(video.duration ? Number(video.duration) * 1000 : null) ??
    parseTagDuration(tag(video, 'DURATION') ?? undefined);

  const audioStreams: AudioStreamInfo[] = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name ?? 'unknown',
      language: normalizeLanguageTag(tag(s, 'language')),
      title: tag(s, 'title'),
      channels: s.channels ?? 0,
      channelLayout: s.channel_layout ?? null,
      bitrate: toInt(s.bit_rate) ?? toInt(tag(s, 'BPS')),
      isDefault: flag(s, 'default'),
    }));

  const subtitleStreams: SubtitleStreamInfo[] = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s) => {
      const title = tag(s, 'title');
      const codec = s.codec_name ?? 'unknown';
      return {
        index: s.index,
        codec,
        language: normalizeLanguageTag(tag(s, 'language')),
        title,
        isDefault: flag(s, 'default'),
        isForced: flag(s, 'forced') || /\bforced\b/i.test(title ?? ''),
        isHearingImpaired: flag(s, 'hearing_impaired') || /\b(?:sdh|cc|hearing[\s-]?impaired)\b/i.test(title ?? ''),
        isText: TEXT_SUBTITLE_CODECS.has(codec),
      };
    });

  return {
    container: out.format?.format_name ?? null,
    durationMs,
    bitrate: toInt(out.format?.bit_rate),
    videoCodec: video.codec_name ?? null,
    videoProfile: video.profile ?? null,
    videoBitDepth: bitDepth(video),
    width: toInt(video.width),
    height: toInt(video.height),
    frameRate: parseFrameRate(video.avg_frame_rate) ?? parseFrameRate(video.r_frame_rate),
    hdr: detectHdr(video),
    audioStreams,
    subtitleStreams,
  };
}

/** Last meaningful line of ffprobe's stderr, e.g. "Invalid data found when processing input". */
function probeFailureMessage(err: unknown, stderr: string | undefined): string {
  const lines = (stderr ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
  let msg: string;
  if (e?.killed || e?.signal === 'SIGKILL') msg = 'ffprobe timed out';
  else if (e?.code === 'ENOENT') msg = 'ffprobe not found (set FFPROBE_PATH)';
  else msg = lines.at(-1) ?? e?.message ?? 'ffprobe failed';
  return msg.length > 500 ? `${msg.slice(0, 497)}...` : msg;
}

/** Runs the real ffprobe binary (config.ffprobePath). */
export class FfprobeProber implements Prober {
  constructor(
    private readonly bin: string,
    private readonly timeoutMs = 60_000,
  ) {}

  probe(file: string): Promise<ProbeResult> {
    // Paths are always absolute (start with "/"), so they can never be mistaken for ffprobe options or URLs.
    // A downloaded file that is really a manifest or reference file (DASH, HLS, concat script, mov drefs …) must
    // not make ffprobe open network URLs (SSRF). `-protocol_whitelist file` alone is not enough — the dash demuxer
    // opens its fragments outside it — so only the demuxers of real video files are allowed (SAFE_INPUT_ARGS).
    const args = ['-v', 'error', '-hide_banner', ...SAFE_INPUT_ARGS, '-show_format', '-show_streams', '-of', 'json', file];
    return new Promise((resolve, reject) => {
      execFile(
        this.bin,
        args,
        { timeout: this.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024, windowsHide: true },
        (err, stdout, stderr) => {
          if (err) return reject(new ProbeError(probeFailureMessage(err, stderr)));
          try {
            resolve(mapProbeOutput(JSON.parse(stdout) as FfprobeOutput));
          } catch (e) {
            reject(e instanceof ProbeError ? e : new ProbeError(`Unreadable ffprobe output: ${(e as Error).message}`));
          }
        },
      );
    });
  }
}
