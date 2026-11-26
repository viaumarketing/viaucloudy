import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import type { MediaSpec, Palette } from '../catalog/types';

const exec = promisify(execFile);

export interface FfmpegFeatures {
  ffmpeg: string;
  drawtext: boolean;
  gradients: boolean;
  hevc: boolean;
  /** A bold display font for drawtext, or null (text overlays are skipped). */
  fontFile: string | null;
}

/** Fonts tried in order (Linux packages, macOS); the brand display font first. */
const FONT_CANDIDATES = [
  '/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf',
  '/usr/share/fonts/opentype/inter/Inter-Bold.otf',
  '/usr/share/fonts/truetype/inter/Inter-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/Library/Fonts/Arial Bold.ttf',
];

async function resolveFont(): Promise<string | null> {
  for (const f of FONT_CANDIDATES) if (existsSync(f)) return f;
  for (const family of ['Plus Jakarta Sans:bold', 'Inter Display:bold', 'Inter:bold', 'sans:bold']) {
    try {
      const { stdout } = await exec('fc-match', ['-f', '%{file}', family]);
      if (stdout && existsSync(stdout.trim())) return stdout.trim();
    } catch {
      return null; // no fontconfig
    }
  }
  return null;
}

/** What the local ffmpeg build can do (minimal builds lack drawtext / libx265). */
export async function probeFfmpeg(ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg'): Promise<FfmpegFeatures> {
  const run = async (args: string[]) => (await exec(ffmpeg, ['-hide_banner', ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;
  let filters: string;
  let encoders: string;
  try {
    [filters, encoders] = await Promise.all([run(['-filters']), run(['-encoders'])]);
  } catch (err) {
    throw new Error(`ffmpeg is required to generate the demo media (${(err as Error).message})`);
  }
  const has = (list: string, name: string) => new RegExp(`\\s${name}\\s`).test(list);
  return {
    ffmpeg,
    drawtext: has(filters, 'drawtext'),
    gradients: has(filters, 'gradients'),
    hevc: has(encoders, 'libx265'),
    fontFile: await resolveFont(),
  };
}

const hex = (color: string) => `0x${color.replace('#', '')}`;

/** Text drawn on a clip (read from files so titles never need filter-graph escaping). */
export interface ClipOverlay {
  titleFile: string;
  subtitleFile: string | null;
  /** Small technical caption ("1920×1080 · H.264 · AAC · MP4") so testers can see which file plays. */
  techFile: string;
  /** Episode markers: banners shown during the intro and the end credits. */
  markers?: { introStartSec: number; introEndSec: number; creditsStartSec: number };
  introFile?: string;
  creditsFile?: string;
}

export interface ClipJob {
  spec: MediaSpec;
  palette: Palette;
  /** Deterministic variation (gradient motion, audio pitch). */
  seed: number;
  overlay: ClipOverlay;
  /** Temporary SRT files to embed, one per `spec.embeddedSubtitles` entry. */
  embeddedSubtitleFiles: string[];
  output: string;
}

/** Path → filter-graph-safe value (only used for temp files we name ourselves). */
const filterPath = (p: string) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");

const LANGUAGE_NAMES: Record<string, string> = { eng: 'English', spa: 'Spanish', fra: 'French', jpn: 'Japanese', deu: 'German' };

function videoSource(job: ClipJob, f: FfmpegFeatures): string {
  const { spec, palette, seed } = job;
  const common = `s=${spec.width}x${spec.height}:r=24:d=${spec.durationSec}`;
  const pattern = spec.pattern ?? 'gradients';
  if (pattern === 'gradients' && f.gradients) {
    return `gradients=${common}:c0=${hex(palette.base)}:c1=${hex(palette.from)}:c2=${hex(palette.to)}:n=3:speed=0.015:seed=${seed}`;
  }
  if (pattern === 'smptehdbars') return `smptehdbars=${common}`;
  return `testsrc2=${common}`;
}

function drawtextChain(job: ClipJob, f: FfmpegFeatures): string {
  if (!f.drawtext || !f.fontFile) return '';
  const font = `fontfile='${filterPath(f.fontFile)}'`;
  const h = job.spec.height;
  const shadow = 'shadowcolor=0x000000@0.55:shadowx=2:shadowy=2';
  const parts = [
    `drawtext=${font}:textfile='${filterPath(job.overlay.titleFile)}':expansion=none:fontcolor=0xF4F6FB:fontsize=${Math.round(h / 10)}:x=(w-tw)/2:y=(h-th)/2-${Math.round(h / 14)}:${shadow}`,
    `drawtext=${font}:text='%{pts\\:hms}':fontcolor=0xF4F6FB@0.85:fontsize=${Math.round(h / 26)}:x=(w-tw)/2:y=h/2+${Math.round(h / 9)}:${shadow}`,
    `drawtext=${font}:text='ViauCloudy demo':fontcolor=0xA7B0C4:fontsize=${Math.round(h / 34)}:x=${Math.round(h / 18)}:y=h-${Math.round(h / 12)}`,
    `drawtext=${font}:textfile='${filterPath(job.overlay.techFile)}':expansion=none:fontcolor=0xA7B0C4:fontsize=${Math.round(h / 34)}:x=w-tw-${Math.round(h / 18)}:y=h-${Math.round(h / 12)}`,
  ];
  if (job.overlay.subtitleFile) {
    parts.push(
      `drawtext=${font}:textfile='${filterPath(job.overlay.subtitleFile)}':expansion=none:fontcolor=0xA7B0C4:fontsize=${Math.round(h / 22)}:x=(w-tw)/2:y=(h-th)/2+${Math.round(h / 30)}:${shadow}`,
    );
  }
  const m = job.overlay.markers;
  if (m && job.overlay.introFile && job.overlay.creditsFile) {
    const banner = `fontcolor=0xFFD166:fontsize=${Math.round(h / 24)}:x=(w-tw)/2:y=${Math.round(h / 12)}:box=1:boxcolor=0x07090F@0.6:boxborderw=12`;
    parts.push(`drawtext=${font}:textfile='${filterPath(job.overlay.introFile)}':expansion=none:${banner}:enable='between(t,${m.introStartSec},${m.introEndSec})'`);
    parts.push(`drawtext=${font}:textfile='${filterPath(job.overlay.creditsFile)}':expansion=none:${banner}:enable='gte(t,${m.creditsStartSec})'`);
  }
  return parts.join(',');
}

/** A soft two-tone stereo hum per audio track (left/right at different pitches, slowly pulsing). */
function audioSource(track: number, job: ClipJob): string {
  const base = 196 * 2 ** (((job.seed + track * 5) % 12) / 12);
  const env = '(0.65+0.35*sin(2*PI*0.25*t))';
  const left = `0.07*sin(2*PI*${base.toFixed(2)}*t)*${env}`;
  const right = `0.07*sin(2*PI*${(base * 1.5).toFixed(2)}*t)*${env}`;
  return `aevalsrc=${left}|${right}:s=48000:d=${job.spec.durationSec}`;
}

/** Full ffmpeg argument list for one clip. */
export function buildClipArgs(job: ClipJob, f: FfmpegFeatures): string[] {
  const { spec } = job;
  const hevc = spec.video === 'hevc' && f.hevc;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', videoSource(job, f)];
  spec.audio.forEach((_, i) => args.push('-f', 'lavfi', '-i', audioSource(i, job)));
  for (const srt of job.embeddedSubtitleFiles) args.push('-i', srt);

  const text = drawtextChain(job, f);
  args.push('-filter_complex', `[0:v]format=yuv420p${text ? `,${text}` : ''}[v]`, '-map', '[v]');
  spec.audio.forEach((_, i) => args.push('-map', `${i + 1}:a`));
  job.embeddedSubtitleFiles.forEach((_, i) => args.push('-map', `${spec.audio.length + 1 + i}:s`));

  const gop = '48'; // a keyframe every 2 s keeps HLS segmenting and seeking cheap
  if (hevc) {
    args.push('-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '30', '-x265-params', `keyint=${gop}:min-keyint=${gop}:scenecut=0:log-level=error`);
    if (spec.container === 'mp4') args.push('-tag:v', 'hvc1');
  } else {
    const big = spec.width * spec.height > 1920 * 1080;
    args.push('-c:v', 'libx264', '-preset', big ? 'ultrafast' : 'veryfast', '-crf', big ? '32' : '28', '-g', gop, '-keyint_min', gop, '-sc_threshold', '0');
  }
  args.push('-pix_fmt', 'yuv420p', '-threads', '2');
  if (spec.audioCodec === 'ac3') args.push('-c:a', 'ac3', '-b:a', '192k');
  else args.push('-c:a', 'aac', '-b:a', '96k');
  args.push('-ac', '2', '-ar', '48000');
  spec.audio.forEach((lang, i) => {
    args.push(`-metadata:s:a:${i}`, `language=${lang}`, `-metadata:s:a:${i}`, `title=${LANGUAGE_NAMES[lang] ?? lang}`);
    args.push(`-disposition:a:${i}`, i === 0 ? 'default' : '0');
  });
  if (job.embeddedSubtitleFiles.length) {
    args.push('-c:s', spec.container === 'mp4' ? 'mov_text' : 'srt');
    (spec.embeddedSubtitles ?? []).forEach((lang, i) => {
      args.push(`-metadata:s:s:${i}`, `language=${lang}`, `-metadata:s:s:${i}`, `title=${LANGUAGE_NAMES[lang] ?? lang}`);
    });
  }
  if (spec.container === 'mp4') args.push('-movflags', '+faststart');
  args.push('-t', String(spec.durationSec), job.output);
  return args;
}

export async function runFfmpeg(f: FfmpegFeatures, args: string[]): Promise<void> {
  try {
    await exec(f.ffmpeg, args, { maxBuffer: 16 * 1024 * 1024 });
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(`ffmpeg failed for ${args[args.length - 1]}: ${stderr || (err as Error).message}`);
  }
}
