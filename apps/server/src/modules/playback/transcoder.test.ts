import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSampleVideo } from '../../../test/media';
import { AppError } from '../../lib/errors';
import { uniformSegments } from './hls';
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

  it('detects zscale support of the ffmpeg build', async () => {
    const m = manager({ ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg' });
    expect(await m.features()).toEqual({ zscale: true });
    const none = manager({ ffmpegPath: path.join(dir, 'missing-ffmpeg') });
    expect(await none.features()).toEqual({ zscale: false });
  });
});
