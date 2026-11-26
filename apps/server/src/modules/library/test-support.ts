import { copyFile, mkdir, mkdtemp, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSampleVideo } from '../../../test/media';
import { libraries } from '../../db/schema';
import type { TestContext } from '../../../test/helpers';

/**
 * Test-only helpers for the library module: tiny synthetic videos (generated once per process with ffmpeg and
 * copied around with unique mtimes so move detection never sees accidental twins) and library rows.
 */

export type SampleKind = 'mkv' | 'mp4' | 'long';

const sources = new Map<SampleKind, Promise<string>>();
let sourceDir: Promise<string> | null = null;
let seq = 0;

function sampleSource(kind: SampleKind): Promise<string> {
  let p = sources.get(kind);
  if (!p) {
    sourceDir ??= mkdtemp(path.join(tmpdir(), 'vc-lib-samples-'));
    p = sourceDir.then((dir) => {
      switch (kind) {
        case 'mp4':
          return createSampleVideo(path.join(dir, 'sample.mp4'), { durationSec: 2, width: 320, height: 180, subtitleLanguages: ['eng'] });
        case 'long':
          return createSampleVideo(path.join(dir, 'long.mkv'), { durationSec: 3, width: 426, height: 240, audioLanguages: ['eng', 'spa'] });
        default:
          return createSampleVideo(path.join(dir, 'sample.mkv'), { durationSec: 2, width: 320, height: 180 });
      }
    });
    sources.set(kind, p);
  }
  return p;
}

/** Copies a sample video to `target` with a unique mtime (or the given one). Returns the mtime used. */
export async function placeVideo(target: string, kind: SampleKind = 'mkv', mtime?: Date): Promise<Date> {
  const src = await sampleSource(kind);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(src, target);
  const t = mtime ?? new Date(Date.UTC(2024, 0, 1) + ++seq * 1000);
  await utimes(target, t, t);
  return t;
}

export async function placeFile(target: string, content = 'x'): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

export async function placeSrt(target: string, text = 'Hello'): Promise<void> {
  await placeFile(target, `1\n00:00:00,000 --> 00:00:01,000\n${text}\n`);
}

export async function mtimeOf(file: string): Promise<Date> {
  return (await stat(file)).mtime;
}

/** The first MEDIA_ROOT of the test config, created on demand. */
export async function mediaRoot(t: TestContext): Promise<string> {
  const root = t.config.mediaRoots[0]!;
  await mkdir(root, { recursive: true });
  return root;
}

export async function insertLibrary(
  t: TestContext,
  values: Partial<typeof libraries.$inferInsert> & { type: 'movies' | 'shows'; paths: string[] },
): Promise<typeof libraries.$inferSelect> {
  for (const p of values.paths) await mkdir(p, { recursive: true });
  const [row] = await t.db
    .insert(libraries)
    .values({ name: values.type === 'movies' ? 'Movies' : 'Shows', metadataProvider: values.type === 'movies' ? 'tmdb' : 'tvdb', ...values })
    .returning();
  return row!;
}
