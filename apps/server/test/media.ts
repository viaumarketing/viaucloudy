import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface SampleVideoOptions {
  durationSec?: number;
  width?: number;
  height?: number;
  /** libx264 (default), libx265, mpeg4, libvpx-vp9 ... */
  videoCodec?: string;
  /** aac (default), ac3, libopus, mp3 ... */
  audioCodec?: string;
  /** Number of audio tracks (each tagged with a language from `audioLanguages`). */
  audioLanguages?: string[];
  /** Embedded text subtitle languages (srt → stored as subrip in mkv, mov_text in mp4). */
  subtitleLanguages?: string[];
  fps?: number;
}

/**
 * Generates a small synthetic video with ffmpeg's lavfi test sources. The container is inferred from the
 * file extension (.mkv, .mp4, .avi, .ts ...). Keyframe every second so seeking/segmenting is fast in tests.
 */
export async function createSampleVideo(file: string, opts: SampleVideoOptions = {}): Promise<string> {
  const d = opts.durationSec ?? 12;
  const w = opts.width ?? 640;
  const h = opts.height ?? 360;
  const fps = opts.fps ?? 24;
  const audioLangs = opts.audioLanguages ?? ['eng'];
  const subLangs = opts.subtitleLanguages ?? [];
  const ext = path.extname(file).slice(1);
  await mkdir(path.dirname(file), { recursive: true });

  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  args.push('-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=${fps}:duration=${d}`);
  audioLangs.forEach((_, i) => args.push('-f', 'lavfi', '-i', `sine=frequency=${440 + i * 110}:duration=${d}`));

  const srtFiles: string[] = [];
  for (const lang of subLangs) {
    const srt = `${file}.${lang}.tmp.srt`;
    const { writeFile } = await import('node:fs/promises');
    let body = '';
    for (let s = 0, n = 1; s < d; s += 3, n++) {
      const t = (x: number) => `00:00:${String(x).padStart(2, '0')},000`;
      body += `${n}\n${t(s)} --> ${t(Math.min(s + 2, d))}\n[${lang}] Line ${n}\n\n`;
    }
    await writeFile(srt, body);
    srtFiles.push(srt);
    args.push('-i', srt);
  }

  args.push('-map', '0:v');
  audioLangs.forEach((_, i) => args.push('-map', `${i + 1}:a`));
  subLangs.forEach((_, i) => args.push('-map', `${i + 1 + audioLangs.length}:s`));

  args.push('-c:v', opts.videoCodec ?? 'libx264', '-pix_fmt', 'yuv420p', '-g', String(fps), '-keyint_min', String(fps));
  if ((opts.videoCodec ?? 'libx264') === 'libx264') args.push('-preset', 'ultrafast');
  args.push('-c:a', opts.audioCodec ?? 'aac', '-ac', '2');
  if (subLangs.length) args.push('-c:s', ext === 'mp4' || ext === 'm4v' ? 'mov_text' : 'srt');
  audioLangs.forEach((lang, i) => args.push(`-metadata:s:a:${i}`, `language=${lang}`));
  subLangs.forEach((lang, i) => args.push(`-metadata:s:s:${i}`, `language=${lang}`));
  args.push(file);

  await run(process.env.FFMPEG_PATH ?? 'ffmpeg', args);
  const { rm } = await import('node:fs/promises');
  await Promise.all(srtFiles.map((f) => rm(f, { force: true })));
  return file;
}

/** Writes a sidecar .srt subtitle file. */
export async function createSrt(file: string, lines: Array<[startSec: number, endSec: number, text: string]>): Promise<string> {
  const { writeFile } = await import('node:fs/promises');
  const t = (x: number) => {
    const hh = String(Math.floor(x / 3600)).padStart(2, '0');
    const mm = String(Math.floor((x % 3600) / 60)).padStart(2, '0');
    const ss = String(Math.floor(x % 60)).padStart(2, '0');
    return `${hh}:${mm}:${ss},000`;
  };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, lines.map(([a, b, txt], i) => `${i + 1}\n${t(a)} --> ${t(b)}\n${txt}\n`).join('\n'));
  return file;
}
