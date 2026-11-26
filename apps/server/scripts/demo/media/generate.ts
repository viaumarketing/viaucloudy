import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import type { DemoCatalog, DemoMovie, DemoShow, MediaSpec } from '../catalog/types';
import { withDirLock } from '../lock';
import { runLimited, seedOf } from '../util';
import { buildClipArgs, probeFfmpeg, runFfmpeg, type ClipJob, type FfmpegFeatures } from './ffmpeg';
import { episodeFile, movieFile, sidecarFile } from './paths';
import { buildSrt } from './subtitles';

/** Bump when the clip recipe changes so cached files are re-encoded. */
const RECIPE_VERSION = 2;
const MANIFEST = '.viaucloudy-demo-media.json';

interface Manifest {
  files: Record<string, string>;
}

/**
 * One file of the demo media set. `make` writes it to `target` (a temp path next to the final file) and
 * resolves to true when it had to fall back for a missing ffmpeg feature (see DEGRADED).
 */
interface PlannedFile {
  path: string;
  /** Recipe fingerprint: a cached file is reused only when it was produced from the same recipe. */
  fingerprint: string;
  /** Video codec of a clip (absent for subtitle files). */
  video?: MediaSpec['video'];
  make: (target: string, ctx: MakeContext) => Promise<boolean>;
}

/**
 * Manifest suffix of a clip made without captions (no drawtext / font) or as H.264 instead of HEVC (no libx265).
 * Such a clip is made again once the local ffmpeg can do better, instead of staying cached forever.
 */
const DEGRADED = '+degraded';

/** True when a clip of `spec` would come out degraded with these ffmpeg features. */
export const degradedWith = (f: FfmpegFeatures, spec: Pick<MediaSpec, 'video'>): boolean =>
  !f.drawtext || !f.fontFile || (spec.video === 'hevc' && !f.hevc);

interface MakeContext {
  ffmpeg: FfmpegFeatures;
  /** Scratch dir for overlay text / embedded subtitle files. */
  scratch: string;
}

export interface MediaReport {
  files: number;
  generated: number;
  reused: number;
  bytes: number;
}

const fingerprint = (value: unknown) =>
  createHash('sha1').update(JSON.stringify({ v: RECIPE_VERSION, value })).digest('hex').slice(0, 16);

const CODEC_LABEL = { h264: 'H.264', hevc: 'HEVC' } as const;

function techCaption(spec: MediaSpec): string {
  const audio = `${(spec.audioCodec ?? 'aac').toUpperCase()}${spec.audio.length > 1 ? ` ×${spec.audio.length}` : ''}`;
  return `${spec.width}×${spec.height} · ${CODEC_LABEL[spec.video]} · ${audio} · ${spec.container.toUpperCase()}`;
}

interface ClipText {
  title: string;
  subtitle: string | null;
  markers?: ClipJob['overlay']['markers'];
}

function clipFile(spec: MediaSpec, palette: DemoMovie['palette'], seed: number, text: ClipText, srtTitle: string): PlannedFile['make'] {
  return async (target, ctx) => {
    const dir = await mkdtemp(path.join(ctx.scratch, 'clip-'));
    const write = async (name: string, content: string) => {
      const file = path.join(dir, name);
      await writeFile(file, content);
      return file;
    };
    const embedded = await Promise.all(
      (spec.embeddedSubtitles ?? []).map((lang, i) => write(`sub${i}.srt`, buildSrt({ language: lang, durationSec: spec.durationSec, title: srtTitle }))),
    );
    const job: ClipJob = {
      spec,
      palette,
      seed,
      embeddedSubtitleFiles: embedded,
      output: target,
      overlay: {
        titleFile: await write('title.txt', text.title),
        subtitleFile: text.subtitle ? await write('subtitle.txt', text.subtitle) : null,
        techFile: await write('tech.txt', techCaption(spec)),
        markers: text.markers,
        introFile: text.markers ? await write('intro.txt', 'Opening titles') : undefined,
        creditsFile: text.markers ? await write('credits.txt', 'End credits') : undefined,
      },
    };
    await runFfmpeg(ctx.ffmpeg, buildClipArgs(job, ctx.ffmpeg));
    return degradedWith(ctx.ffmpeg, spec);
  };
}

function sidecars(video: string, spec: MediaSpec, srtTitle: string): PlannedFile[] {
  return (spec.sidecarSubtitles ?? []).map((sub) => ({
    path: sidecarFile(video, sub),
    fingerprint: fingerprint({ sub, d: spec.durationSec, srtTitle }),
    make: async (target) => {
      await writeFile(target, buildSrt({ language: sub.tag, durationSec: spec.durationSec, title: srtTitle, sdh: sub.sdh }));
      return false;
    },
  }));
}

function planMovie(mediaDir: string, movie: DemoMovie): PlannedFile[] {
  const video = movieFile(mediaDir, movie);
  const text: ClipText = { title: movie.title, subtitle: String(movie.year) };
  return [
    {
      path: video,
      fingerprint: fingerprint({ spec: movie.media, palette: movie.palette, text }),
      video: movie.media.video,
      make: clipFile(movie.media, movie.palette, seedOf(movie.slug), text, movie.title),
    },
    ...sidecars(video, movie.media, movie.title),
  ];
}

function planShow(mediaDir: string, show: DemoShow): PlannedFile[] {
  const out: PlannedFile[] = [];
  const d = show.media.durationSec;
  const markers = {
    introStartSec: show.markers.introStartSec,
    introEndSec: show.markers.introEndSec,
    creditsStartSec: d - show.markers.creditsBeforeEndSec,
  };
  for (const season of show.seasons) {
    season.episodes.forEach((ep, i) => {
      const n = i + 1;
      const video = episodeFile(mediaDir, show, season.number, n, ep.name);
      const label = `S${season.number}:E${n} · ${ep.name}`;
      const text: ClipText = { title: show.title, subtitle: label, markers };
      out.push({
        path: video,
        fingerprint: fingerprint({ spec: show.media, palette: show.palette, text }),
        video: show.media.video,
        make: clipFile(show.media, show.palette, seedOf(`${show.slug}:${season.number}:${n}`), text, `${show.title} ${label}`),
      });
      out.push(...sidecars(video, show.media, `${show.title} ${label}`));
    });
  }
  return out;
}

export function planDemoMedia(catalog: Pick<DemoCatalog, 'movies' | 'shows'>, mediaDir: string): PlannedFile[] {
  return [...catalog.movies.flatMap((m) => planMovie(mediaDir, m)), ...catalog.shows.flatMap((s) => planShow(mediaDir, s))];
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    const s = await stat(file);
    return s.isFile() && s.size > 0 ? s.size : null;
  } catch {
    return null;
  }
}

async function readManifest(file: string): Promise<Manifest> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<Manifest>;
    return { files: parsed.files ?? {} };
  } catch {
    return { files: {} };
  }
}

/**
 * Make sure every demo clip and sidecar subtitle exists in `mediaDir`. Files are cached: existing files made
 * from the same recipe are kept, so many stacks can share one copy. New files are written under a hidden temp
 * name (ignored by the scanner) and renamed into place, and generation is serialized with a lock directory.
 */
export async function ensureDemoMedia(
  catalog: Pick<DemoCatalog, 'movies' | 'shows'>,
  mediaDir: string,
  opts: {
    log?: (msg: string) => void;
    concurrency?: number;
    /** What the local ffmpeg can do (default: probe it). */
    probe?: () => Promise<FfmpegFeatures>;
  } = {},
): Promise<MediaReport> {
  const log = opts.log ?? (() => undefined);
  let features: Promise<FfmpegFeatures> | null = null;
  const ffmpegFeatures = () => (features ??= (opts.probe ?? probeFfmpeg)());
  const canImprove = async (file: PlannedFile) => file.video !== undefined && !degradedWith(await ffmpegFeatures(), { video: file.video });
  const plan = planDemoMedia(catalog, mediaDir);
  await mkdir(mediaDir, { recursive: true });
  return withDirLock(
    path.join(mediaDir, '.generate.lock'),
    async () => {
      const manifestFile = path.join(mediaDir, MANIFEST);
      const manifest = await readManifest(manifestFile);
      const rel = (p: string) => path.relative(mediaDir, p);
      const missing: PlannedFile[] = [];
      let bytes = 0;
      for (const file of plan) {
        const size = await sizeOf(file.path);
        const recorded = manifest.files[rel(file.path)];
        const reusable =
          size !== null &&
          (recorded === undefined ||
            recorded === file.fingerprint ||
            // A degraded clip stays until ffmpeg gains what it lacked (only then is ffmpeg probed at all).
            (recorded === `${file.fingerprint}${DEGRADED}` && !(await canImprove(file))));
        if (reusable) {
          manifest.files[rel(file.path)] ??= file.fingerprint;
          bytes += size;
        } else {
          missing.push(file);
        }
      }
      const report: MediaReport = { files: plan.length, generated: 0, reused: plan.length - missing.length, bytes };
      if (missing.length) {
        log(`Generating ${missing.length} demo media file(s) in ${mediaDir} (cached for later runs)…`);
        const ffmpeg = await ffmpegFeatures();
        if (!ffmpeg.drawtext || !ffmpeg.fontFile) log('ffmpeg has no drawtext filter or no font was found: clips will have no captions');
        if (!ffmpeg.hevc) log('ffmpeg has no libx265: the HEVC demo clip is encoded as H.264');
        const scratch = await mkdtemp(path.join(tmpdir(), 'viaucloudy-demo-'));
        const limit = opts.concurrency ?? Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2)));
        try {
          await runLimited(missing, limit, async (file) => {
            await mkdir(path.dirname(file.path), { recursive: true });
            const temp = path.join(path.dirname(file.path), `.partial-${randomBytes(4).toString('hex')}-${path.basename(file.path)}`);
            let degraded: boolean;
            try {
              degraded = await file.make(temp, { ffmpeg, scratch });
              await rename(temp, file.path);
            } finally {
              await rm(temp, { force: true });
            }
            manifest.files[rel(file.path)] = degraded ? `${file.fingerprint}${DEGRADED}` : file.fingerprint;
            report.generated++;
            report.bytes += (await sizeOf(file.path)) ?? 0;
            log(`  ✓ ${rel(file.path)}`);
          });
        } finally {
          await rm(scratch, { recursive: true, force: true });
          await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
        }
      } else {
        await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
      }
      return report;
    },
    { onWait: (owner) => log(`Waiting for another process (pid ${owner.pid}) that is generating demo media…`) },
  );
}
