import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdminTitleDetail } from '@viaucloudy/contracts';
import { createTestContext, type TestContext, type TestUser } from '../../../test/helpers';
import { episodes } from '../../db/schema';
import { requester } from '../admin/test-support';
import { seedLibrary, seedShow } from '../playback/test-support';
import { markersFromChapters, sanitize } from './detect';
import { findSharedSegment, FP_SECONDS_PER_ITEM } from './fingerprint';

const run = promisify(execFile);

/** A melody that never repeats: a note every 0.25 s, its pitch from a hash of the note number and `seed`. */
const melody = (seed: number) =>
  `0.4*sin(2*PI*220*pow(2,mod(floor(abs(sin(floor(t*4)*12.9898+${seed}))*43758),24)/12)*t)` +
  `+0.25*sin(2*PI*110*pow(2,mod(floor(abs(sin(floor(t*2)*78.233+${seed}))*24634),12)/12)*t)`;

/**
 * An "episode": 10 s of its own audio, the shared 30 s theme (intro), 70 s of its own audio, then the shared 25 s
 * credits music. Intro 10–40 s, credits from 110 s, 135 s long. `chapters` adds named chapters to the file.
 */
async function episodeFile(dir: string, n: number, chapters?: Array<[number, number, string]>): Promise<string> {
  const file = path.join(dir, `ep${n}.mkv`);
  const parts: Array<[number, number]> = [[n * 17 + 1, 10], [7, 30], [n * 31 + 5, 70], [99, 25]];
  const args = ['-v', 'error', '-y'];
  for (const [seed, d] of parts) args.push('-f', 'lavfi', '-i', `aevalsrc='${melody(seed)}':s=22050:d=${d}`);
  args.push('-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=5:d=135');
  let mapMeta: string[] = [];
  if (chapters) {
    const meta = path.join(dir, `ep${n}.ffmeta`);
    await writeFile(
      meta,
      ';FFMETADATA1\n' +
        chapters.map(([s, e, title]) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${s * 1000}\nEND=${e * 1000}\ntitle=${title}\n`).join(''),
    );
    args.push('-i', meta);
    mapMeta = ['-map_metadata', '5', '-map_chapters', '5'];
  }
  args.push(
    '-filter_complex', '[0][1][2][3]concat=n=4:v=0:a=1[a]',
    '-map', '4:v', '-map', '[a]', ...mapMeta,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '96k',
    file,
  );
  await run('ffmpeg', args);
  return file;
}

describe('marker detection', () => {
  describe('chapters', () => {
    it('reads intro and credits chapters by name, ignoring generic and implausible ones', () => {
      const m = markersFromChapters(
        [
          { startSec: 0, endSec: 60, title: 'Chapter 1' },
          { startSec: 60, endSec: 110, title: 'Opening' },
          { startSec: 110, endSec: 1300, title: 'Chapter 3' },
          { startSec: 1300, endSec: 1400, title: 'End Credits' },
        ],
        1400,
      );
      expect(m).toEqual({ introStartMs: 60_000, introEndMs: 110_000, creditsStartMs: 1_300_000 });
      // An "Intro" chapter longer than 3 minutes, or "Credits" in the first half, is not taken.
      expect(
        markersFromChapters(
          [
            { startSec: 0, endSec: 400, title: 'Intro' },
            { startSec: 400, endSec: 500, title: 'Credits' },
          ],
          1400,
        ),
      ).toEqual({ introStartMs: null, introEndMs: null, creditsStartMs: null });
    });

    it('sanitize drops markers that the admin rules would refuse', () => {
      expect(sanitize({ introStartMs: 5_000, introEndMs: 4_000, creditsStartMs: 90_000 }, 100)).toEqual({
        introStartMs: null,
        introEndMs: null,
        creditsStartMs: 90_000,
      });
      expect(sanitize({ introStartMs: 0, introEndMs: 60_000, creditsStartMs: 50_000 }, 100).creditsStartMs).toBeNull();
      expect(sanitize({ introStartMs: null, introEndMs: null, creditsStartMs: 100_000 }, 100).creditsStartMs).toBeNull();
    });
  });

  describe('findSharedSegment', () => {
    // Deterministic pseudo-random 32-bit values.
    const noise = (n: number, seed: number) => {
      let s = seed;
      return Uint32Array.from({ length: n }, () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0));
    };
    const concat = (...parts: Uint32Array[]) => Uint32Array.from(parts.flatMap((p) => [...p]));

    it('finds the shared run at different offsets, tolerating flipped bits and a short gap', () => {
      const theme = noise(300, 7); // ~37 s
      const a = concat(noise(100, 1), theme, noise(200, 2));
      const noisyTheme = theme.map((v, i) => (i % 9 === 0 ? (v ^ 0b101) >>> 0 : v)); // 2 bits off now and then
      noisyTheme.set(noise(10, 5), 150); // a 1.2 s sound effect over the theme
      const b = concat(noise(40, 3), noisyTheme, noise(260, 4));
      const seg = findSharedSegment(a, b, 15)!;
      expect(seg.aStart / FP_SECONDS_PER_ITEM).toBeCloseTo(100, 0);
      expect(seg.aEnd / FP_SECONDS_PER_ITEM).toBeCloseTo(400, 0);
      expect(seg.bStart / FP_SECONDS_PER_ITEM).toBeCloseTo(40, 0);
    });

    it('returns null for unrelated audio and for shared runs shorter than the minimum', () => {
      expect(findSharedSegment(noise(500, 1), noise(500, 2), 15)).toBeNull();
      const jingle = noise(40, 9); // ~5 s
      expect(findSharedSegment(concat(noise(100, 1), jingle), concat(noise(60, 2), jingle), 15)).toBeNull();
    });
  });

  describe('season detection (real ffmpeg)', () => {
    let t: TestContext;
    let admin: TestUser;
    let dir: string;
    let files: string[];

    beforeAll(async () => {
      t = await createTestContext();
      dir = path.join(t.config.mediaRoots[0]!, 'marker-samples');
      await mkdir(dir, { recursive: true });
      files = await Promise.all([
        episodeFile(dir, 1),
        episodeFile(dir, 2),
        episodeFile(dir, 3, [
          [0, 12, 'Prologue'],
          [12, 42, 'Opening'],
          [42, 112, 'Episode'],
          [112, 135, 'Ending'],
        ]),
        episodeFile(dir, 4),
      ]);
    }, 120_000);
    afterAll(() => t.close());
    beforeEach(async () => {
      await t.reset();
      admin = await t.createUser({ role: 'admin', plan: null });
    });

    const markersOf = async (episodeId: string) => {
      const [e] = await t.db.select().from(episodes).where(eq(episodes.id, episodeId));
      return e!;
    };

    it('finds intros and credits from shared audio and chapters, and never touches manual markers', async () => {
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, {
        libraryId: lib.id,
        episodes: [
          { season: 1, episode: 1, file: files[0]! },
          { season: 1, episode: 2, file: files[1]! },
          { season: 1, episode: 3, file: files[2]! },
          { season: 1, episode: 4, file: files[3]!, markers: { introStartMs: 1_000, introEndMs: 2_000 } },
        ],
      });
      await t.db.update(episodes).set({ markersSource: 'manual' }).where(eq(episodes.id, show.episodes[3]!.id));

      expect(await t.app.services.markers.runPending()).toBe(1);

      for (const e of show.episodes.slice(0, 2)) {
        const m = await markersOf(e.id);
        expect(m.markersSource).toBe('fingerprint');
        expect(m.introStartMs! / 1000).toBeGreaterThan(8);
        expect(m.introStartMs! / 1000).toBeLessThan(12);
        expect(m.introEndMs! / 1000).toBeGreaterThan(37);
        expect(m.introEndMs! / 1000).toBeLessThan(42);
        expect(m.creditsStartMs! / 1000).toBeGreaterThan(107);
        expect(m.creditsStartMs! / 1000).toBeLessThan(113);
        expect(m.markersCheckedAt).toBeInstanceOf(Date);
      }
      // Episode 3 has named chapters: exact, and taken over the audio.
      expect(await markersOf(show.episodes[2]!.id)).toMatchObject({
        markersSource: 'chapters',
        introStartMs: 12_000,
        introEndMs: 42_000,
        creditsStartMs: 112_000,
      });
      // Manual markers stay as typed.
      expect(await markersOf(show.episodes[3]!.id)).toMatchObject({ markersSource: 'manual', introStartMs: 1_000, introEndMs: 2_000 });

      // Nothing pending any more.
      expect(await t.app.services.markers.runPending()).toBe(0);

      // The admin shows the source; "detect again" clears and redoes detected ones only.
      const req = requester(t);
      const detail = (await req('GET', `/admin/titles/${show.title.id}`, admin.token)).json<AdminTitleDetail>();
      const listed = detail.seasons.flatMap((s) => s.episodes);
      expect(listed.map((e) => e.markersSource)).toEqual(['fingerprint', 'fingerprint', 'chapters', 'manual']);
      const res = await req('POST', `/admin/titles/${show.title.id}/markers/detect`, admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ queued: 3 });
      expect((await markersOf(show.episodes[3]!.id)).introStartMs).toBe(1_000);
    }, 120_000);

    it('an admin edit marks markers manual; the setting turns detection off', async () => {
      const lib = await seedLibrary(t, 'shows');
      const show = await seedShow(t, {
        libraryId: lib.id,
        episodes: [
          { season: 1, episode: 1, file: files[0]! },
          { season: 1, episode: 2, file: files[1]! },
        ],
      });
      const req = requester(t);
      const res = await req('PATCH', `/admin/episodes/${show.episodes[0]!.id}`, admin.token, { creditsStartMs: 100_000 });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ markersSource: 'manual', creditsStartMs: 100_000 });

      await t.app.services.settings.set('library.detectMarkers', false);
      expect(await t.app.services.markers.runPending()).toBe(0);
      expect((await markersOf(show.episodes[1]!.id)).markersCheckedAt).toBeNull();
    });
  });
});
