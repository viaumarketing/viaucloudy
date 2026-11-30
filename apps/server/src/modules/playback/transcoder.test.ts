import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSampleVideo } from '../../../test/media';
import { AppError } from '../../lib/errors';
import { uniformSegments } from './hls';
import { probeSegment } from './test-support';
import { TranscodeManager, type StreamPlan } from './transcoder';

/**
 * Transcoder manager behaviour with real ffmpeg. A wrapper runs ffmpeg with `-re` (read input in real time) so
 * encoder progress is predictable: one 2s segment ≈ 2s of wall time.
 */

const execFileAsync = promisify(execFile);

const silent = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return silent; }, level: 'silent' } as unknown as FastifyBaseLogger;

async function until(fn: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('TranscodeManager', () => {
  let dir: string;
  let clip: string;
  let slowFfmpeg: string;
  const managers: TranscodeManager[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'vc-transcoder-'));
    clip = await createSampleVideo(path.join(dir, 'clip.mp4'), { durationSec: 12, width: 320, height: 180 });
    slowFfmpeg = path.join(dir, 'ffmpeg-realtime.sh');
    await writeFile(slowFfmpeg, `#!/bin/sh\nexec ${process.env.FFMPEG_PATH ?? 'ffmpeg'} -re "$@"\n`);
    await chmod(slowFfmpeg, 0o755);
  });
  afterAll(async () => {
    await Promise.all(managers.map((m) => m.stopAll()));
  });

  const manager = (o: Partial<ConstructorParameters<typeof TranscodeManager>[0]> = {}) => {
    const m = new TranscodeManager({ transcodeDir: path.join(dir, 'transcode'), ffmpegPath: slowFfmpeg, vaapiDevice: '/dev/null', log: silent, ...o });
    managers.push(m);
    return m;
  };

  const plan = (o: Partial<StreamPlan> = {}): StreamPlan => ({
    sessionId: randomUUID(),
    generation: 0,
    variant: 'v0',
    mode: 'transcode',
    input: clip,
    sourceContainer: 'mp4',
    segments: uniformSegments(12, 2),
    segmentSeconds: 2,
    video: {
      action: 'transcode',
      codec: 'h264',
      width: 320,
      height: 180,
      frameRate: 24,
      bitrateKbps: 800,
      toneMap: false,
      burnInSubtitleIndex: null,
      deinterlace: false,
      sourceCodec: 'h264',
      sourceProfile: 'High',
      sourceBitDepth: 8,
      sourceHdr: 'sdr',
    },
    audio: { streamIndex: 1, action: 'copy', codec: 'aac', channels: 2, bitrateKbps: 128 },
    hwAccel: 'none',
    preset: 'ultrafast',
    ...o,
  });

  it('pauses an encoder that runs ahead of the player and resumes it when the player catches up', async () => {
    const m = manager({ throttleAheadSegments: 1 });
    const p = plan();
    await m.getSegment(p, 0);
    // ahead = highest - lastRequested(0) > 1 → SIGSTOP once segment 2 is done
    await until(() => m.info(p.sessionId)?.paused === true);
    expect(m.info(p.sessionId)).toMatchObject({ running: true, paused: true });
    // Segment 3 is within the wait window → resume instead of restart
    const file = await m.getSegment(p, 3);
    expect(file).toContain(path.join(p.sessionId, 'v0', 'j1'));
    expect(m.info(p.sessionId)?.paused).toBe(false);
    expect(await readdir(path.join(dir, 'transcode', p.sessionId, 'v0'))).toEqual(['j1']);
    expect(m.info(p.sessionId)?.speed).toBeGreaterThan(0);
    await m.stopSession(p.sessionId);
    expect(m.runningJobs()).toBe(0);
  }, 30_000);

  it('kills idle encoders and restarts on the next request', async () => {
    const m = manager({ idleKillMs: 1_000 });
    const p = plan();
    await m.getSegment(p, 0);
    await until(() => m.info(p.sessionId)?.running === false, 5_000);
    const later = await m.getSegment(p, 4);
    expect(later).toContain(`${path.sep}j2${path.sep}`);
    await m.stopSession(p.sessionId);
  }, 30_000);

  it('a request superseded by a seek fails fast with segment_not_ready (no restart ping-pong)', async () => {
    const m = manager();
    const p = plan();
    const waiting = m.getSegment(p, 1).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 300));
    const far = m.getSegment(p, 5);
    const err = await waiting;
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('segment_not_ready');
    expect((err as AppError).statusCode).toBe(503);
    expect(await far).toContain(`${path.sep}j2${path.sep}00005.ts`);
    await m.stopSession(p.sessionId);
  }, 30_000);

  /** ffmpeg processes whose arguments mention the session (its output folder) — orphans included. */
  const processesOf = async (sessionId: string): Promise<number> => {
    try {
      const { stdout } = await execFileAsync('pgrep', ['-f', sessionId]);
      return stdout.trim().split('\n').filter(Boolean).length;
    } catch {
      return 0; // pgrep exits 1 when nothing matches
    }
  };

  it('stopSession racing an encoder start never leaves an untracked ffmpeg behind', async () => {
    const m = manager();
    for (const delay of [0, 1, 5, 20]) {
      const p = plan();
      const request = m.getSegment(p, 0).catch((e: unknown) => e);
      // Let the request get into restart() (lock, scan, mkdir, feature probe) before the session is stopped.
      await new Promise((r) => (delay === 0 ? setImmediate(r) : setTimeout(r, delay)));
      await m.stopSession(p.sessionId);
      expect(await request).toMatchObject({ statusCode: 503, code: 'segment_not_ready' });
      expect(await processesOf(p.sessionId)).toBe(0);
      await new Promise((r) => setTimeout(r, 300));
      expect(await processesOf(p.sessionId)).toBe(0);
      expect(await readdir(path.join(dir, 'transcode')).catch(() => [])).not.toContain(p.sessionId);
    }
    expect(m.runningJobs()).toBe(0);
    expect(m.sessionIds()).toEqual([]);
  }, 30_000);

  it('a request carrying an older generation (read just before a switch) cannot tear down the newer variant', async () => {
    const m = manager();
    const sessionId = randomUUID();
    const v1 = plan({ sessionId, generation: 1, variant: 'v1' });
    await m.getSegment(v1, 0);
    const v0 = plan({ sessionId, generation: 0, variant: 'v0' });
    await expect(m.getSegment(v0, 0)).rejects.toMatchObject({ statusCode: 404 });
    expect(m.info(sessionId)).toMatchObject({ running: true });
    expect(await m.getSegment(v1, 1)).toContain(path.join(sessionId, 'v1', 'j1'));
    await m.stopSession(sessionId);
    expect(await processesOf(sessionId)).toBe(0);
  }, 30_000);

  it('times out with 503 when the encoder is too slow', async () => {
    const m = manager({ waitTimeoutMs: 500 });
    const p = plan();
    const err = await m.getSegment(p, 2).catch((e: unknown) => e);
    expect((err as AppError).code).toBe('segment_not_ready');
    await m.stopSession(p.sessionId);
  });

  it('failing ffmpeg → 500 transcode_failed; a failing hardware job is retried in software and remembered', async () => {
    const broken = path.join(dir, 'broken-ffmpeg.sh');
    await writeFile(broken, '#!/bin/sh\necho "No VA display found" >&2\nexit 1\n');
    await chmod(broken, 0o755);
    const m = manager({ ffmpegPath: broken });
    const sw = plan();
    const e1 = await m.getSegment(sw, 0).catch((e: unknown) => e);
    expect(e1).toMatchObject({ statusCode: 500, code: 'transcode_failed' });
    const hw = plan({ hwAccel: 'vaapi' });
    expect(m.isHwBroken(hw)).toBe(false);
    const e2 = await m.getSegment(hw, 0).catch((e: unknown) => e);
    expect(e2).toMatchObject({ statusCode: 500, code: 'transcode_failed' });
    expect(m.isHwBroken(hw)).toBe(true);
    // Another codec / pipeline on the same accelerator is not affected
    expect(m.isHwBroken(plan({ hwAccel: 'vaapi', video: { ...hw.video, sourceCodec: 'hevc' } }))).toBe(false);
    expect(m.isHwBroken(plan({ hwAccel: 'vaapi', video: { ...hw.video, toneMap: true } }))).toBe(false);
  });

  it('out-of-range segments are 404; a finished encoder serves everything it produced', async () => {
    const m = manager({ ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg' });
    const p = plan();
    await expect(m.getSegment(p, 6)).rejects.toMatchObject({ statusCode: 404 });
    await expect(m.getSegment(p, -1)).rejects.toMatchObject({ statusCode: 404 });
    for (let i = 0; i < 6; i++) expect(await m.getSegment(p, i)).toContain(`0000${i}.ts`);
    await m.stopSession(p.sessionId);
  });

  it('stopAll kills every encoder (app shutdown) and refuses new work; startup cleanup removes leftover session folders only', async () => {
    const m = manager();
    const p = plan();
    await m.getSegment(p, 0);
    expect(m.runningJobs()).toBe(1);
    await m.stopAll();
    expect(m.runningJobs()).toBe(0);
    await expect(m.getSegment(p, 1)).rejects.toMatchObject({ statusCode: 503 });

    const root = path.join(dir, 'cleanup');
    const leftover = randomUUID();
    await mkdir(path.join(root, leftover, 'v0', 'j1'), { recursive: true });
    await mkdir(path.join(root, 'subs', 'x'), { recursive: true });
    await mkdir(path.join(root, 'keyframes'), { recursive: true });
    const fresh = manager({ transcodeDir: root });
    expect(await fresh.cleanupLeftovers()).toBe(1);
    expect((await readdir(root)).sort()).toEqual(['keyframes', 'subs']);
  }, 20_000);

  it('a broken hardware HEVC encoder is remembered apart from H.264 on the same accelerator', async () => {
    const broken = path.join(dir, 'broken-hw-ffmpeg.sh');
    await writeFile(broken, '#!/bin/sh\nfor a in "$@"; do case $a in *_vaapi) echo "No VA display found" >&2; exit 1 ;; esac; done\nexec ffmpeg "$@"\n');
    await chmod(broken, 0o755);
    const m = manager({ ffmpegPath: broken });
    const hevc = plan({ hwAccel: 'vaapi', video: { ...plan().video, codec: 'hevc' } });
    // Nothing delivered yet: the stream falls back to H.264 in software (HEVC is never encoded in software).
    const file = await m.getSegment(hevc, 0);
    expect(m.isHwBroken(hevc)).toBe(true);
    expect(m.isHwBroken(plan({ hwAccel: 'vaapi' }))).toBe(false);
    expect(m.info(hevc.sessionId)).toMatchObject({ hwAccel: 'none', videoCodec: 'h264' });
    expect((await probeSegment(file)).codecs).toEqual(['h264', 'aac']);
    await m.stopSession(hevc.sessionId);
  });

  describe('fMP4 segments (init.mp4 + .m4s)', () => {
    const fmp4 = (o: Partial<StreamPlan> = {}) => plan({ segmentFormat: 'fmp4', ...o });
    /** init + segment as one file, probed like a player would decode it. */
    const probeFragment = async (init: string, segment: string) => {
      const out = path.join(dir, `frag-${randomUUID()}.mp4`);
      await writeFile(out, Buffer.concat([await readFile(init), await readFile(segment)]));
      return probeSegment(out);
    };

    it('the init segment is produced at the stream start position and is the same after every restart', async () => {
      const m = manager();
      const p = fmp4({ initialSegment: 3 });
      const init = await m.getInitSegment(p);
      expect(init).toBe(path.join(dir, 'transcode', p.sessionId, 'v0', 'j1', 'init.mp4'));
      // The encoder started where playback starts, not at 0.
      const third = await m.getSegment(p, 3);
      expect(third).toBe(path.join(dir, 'transcode', p.sessionId, 'v0', 'j1', '00003.m4s'));
      expect(await readdir(path.join(dir, 'transcode', p.sessionId, 'v0'))).toEqual(['j1']);
      // Seek back to the start: a new encoder, the stream keeps its first init (identical bytes anyway).
      const first = await m.getSegment(p, 0);
      expect(first).toContain(`${path.sep}j2${path.sep}00000.m4s`);
      expect(await m.getInitSegment(p)).toBe(init);
      const j2init = path.join(dir, 'transcode', p.sessionId, 'v0', 'j2', 'init.mp4');
      expect((await readFile(j2init)).equals(await readFile(init))).toBe(true);
      // Absolute fragment times (10s base offset, no MPEG-TS mux delay), whichever encoder made the segment.
      expect((await probeFragment(init, third)).videoStart).toBeCloseTo(10 + 3 * 2, 2);
      expect((await probeFragment(init, first)).videoStart).toBeCloseTo(10, 2);
      const second = await m.getSegment(p, 1);
      const probe = await probeFragment(init, second);
      expect(probe).toMatchObject({ codecs: ['h264', 'aac'] });
      expect(probe.videoStart).toBeCloseTo(12, 2);
      await m.stopSession(p.sessionId);
    }, 30_000);

    it('an init request while an encoder runs waits for that encoder; MPEG-TS streams have no init segment', async () => {
      const m = manager();
      const p = fmp4();
      const segment = m.getSegment(p, 2);
      await new Promise((r) => setTimeout(r, 200));
      const init = await m.getInitSegment(p);
      expect(init).toContain(`${path.sep}j1${path.sep}init.mp4`);
      expect(await segment).toContain(`${path.sep}j1${path.sep}00002.m4s`);
      expect(await readdir(path.join(dir, 'transcode', p.sessionId, 'v0'))).toEqual(['j1']);
      await m.stopSession(p.sessionId);
      await expect(m.getInitSegment(plan())).rejects.toMatchObject({ statusCode: 404 });
      await expect(m.getInitSegment(fmp4({ mode: 'remux' }))).rejects.toMatchObject({ statusCode: 404 });
    }, 30_000);
  });

  describe('disk use under a seek storm (media-1)', () => {
    let longClip: string;
    beforeAll(async () => {
      longClip = await createSampleVideo(path.join(dir, 'long.mkv'), { durationSec: 120, width: 320, height: 180 });
    }, 60_000);

    /**
     * The segment numbers of every segment-like file below a session folder, by encoder (job folder `j1`, `j2`, … in
     * the order they started); `newest` is the running encoder's number (0 when there is none yet).
     */
    async function filesOf(sessionId: string): Promise<{ total: number; newest: number; jobs: Record<number, number[]> }> {
      const root = path.join(dir, 'transcode', sessionId, 'v0');
      const jobs: Record<number, number[]> = {};
      let total = 0;
      for (const job of await readdir(root).catch(() => [] as string[])) {
        const names = (await readdir(path.join(root, job)).catch(() => [] as string[])).filter((f) => /\.(ts|m4s)(\.tmp)?$/.test(f));
        jobs[Number(job.slice(1))] = names.map((name) => Number.parseInt(name, 10));
        total += names.length;
      }
      return { total, newest: Math.max(0, ...Object.keys(jobs).map(Number)), jobs };
    }

    it('a fast remux seeked back and forth keeps only a window of segments on disk', async () => {
      const behind = 3;
      const ahead = 3;
      const window = 3;
      // Plain ffmpeg (no -re): the remux runs far ahead of real time, as on a real server.
      const m = manager({
        ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg',
        throttleAheadSegments: ahead,
        keepBehindSegments: behind,
        waitWindowSegments: window,
      });
      const p = plan({ mode: 'remux', input: longClip, sourceContainer: 'matroska', segments: uniformSegments(120, 2), video: { ...plan().video, action: 'copy' } });
      // What replaced encoders leave behind is what the clean-up bounds. Of the encoder a seek replaces, only its
      // segments in the window around the new playhead stay, at once; the window kept at the previous seek stays until
      // the next housekeeping (every second) drops what left it; one file per segment (a later copy is deleted as a
      // duplicate). Without the clean-up every seek leaves a whole run behind: hundreds of files after these 12 seeks.
      // The running encoder's own files are not counted: how far it gets before the throttle pauses it (checked every
      // 200 ms) depends on the machine's load (a loaded test machine let it write 40-odd segments), not on the clean-up.
      const leftoverBound = (behind + ahead + window + 1) * 2;
      let peak = 0;
      const outsideWindow: string[] = [];
      const targets = [58, 2, 50, 10, 44, 16, 38, 22, 33, 27, 59, 0];
      for (const index of targets) {
        const before = (await filesOf(p.sessionId)).newest;
        expect(await m.getSegment(p, index)).toContain(`${String(index).padStart(5, '0')}.ts`);
        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setTimeout(r, 250));
          const { total, newest, jobs } = await filesOf(p.sessionId);
          peak = Math.max(peak, total - (jobs[newest]?.length ?? 0));
          // The seek replaced encoder `before` (unless that one could serve it): nothing of it outside the window.
          if (before === 0 || newest === before) continue;
          for (const n of jobs[before] ?? []) {
            if (n < index - behind || n > index + ahead + window) outsideWindow.push(`j${before}/${n} after the seek to ${index}`);
          }
        }
      }
      expect(outsideWindow).toEqual([]);
      expect(peak).toBeLessThanOrEqual(leftoverBound);
      // Replaced encoders' folders are gone once nothing in them is needed any more.
      const { jobs } = await filesOf(p.sessionId);
      expect(Object.keys(jobs).length).toBeLessThanOrEqual(2);
      await m.stopSession(p.sessionId);
    }, 60_000);

    it('caps encoder restarts per minute and refuses to start encoders on a full disk', async () => {
      const m = manager({ maxRestartsPerMinute: 2 });
      const p = plan();
      await m.getSegment(p, 0); // start
      await m.getSegment(p, 5); // seek: restart
      // A third (re)start within the minute (a segment before the running encoder) is refused.
      const err = await m.getSegment(p, 2).catch((e: unknown) => e);
      expect(err).toMatchObject({ statusCode: 503, code: 'segment_not_ready' });
      await m.stopSession(p.sessionId);

      const full = manager({ minFreeBytes: Number.MAX_SAFE_INTEGER, minFreeRatio: 1 });
      const q = plan();
      await mkdir(path.join(dir, 'transcode'), { recursive: true });
      await expect(full.getSegment(q, 0)).rejects.toMatchObject({ statusCode: 503, code: 'transcode_limit_reached' });
    }, 30_000);
  });

  it('detects zscale support of the ffmpeg build', async () => {
    const m = manager({ ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg' });
    expect(await m.features()).toEqual({ zscale: true });
    const none = manager({ ffmpegPath: path.join(dir, 'missing-ffmpeg') });
    expect(await none.features()).toEqual({ zscale: false });
  });
});
