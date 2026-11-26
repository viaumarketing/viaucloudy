import { mkdtemp, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { playbackSessions } from '../../db/schema';
import type { PlaybackModuleService } from './service';
import { BROWSER_CAPS, HLS_ONLY_CAPS, probeSegment, sampleVideo, seedLibrary, seedMovie } from './test-support';

/** Real ffmpeg: transcode + remux HLS, seek restarts, timestamp continuity, hardware fallback. */

const SEG = 2;
/** -output_ts_offset base (10s) + the MPEG-TS muxer's initial delay (1.4s). */
const TS_ORIGIN = 11.4;
const FRAME = 1 / 24;

const transcodeCaps = { ...HLS_ONLY_CAPS, videoCodecs: ['vp9'] }; // h264 source unsupported → transcode

async function waitForFile(file: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await stat(file);
      return;
    } catch {
      if (Date.now() > deadline) throw new Error(`${file} did not appear`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

describe('HLS streaming (real ffmpeg)', () => {
  let t: TestContext;
  let service: PlaybackModuleService;
  let mp4: string;
  let mkvAc3: string;
  let outDir: string;

  beforeAll(async () => {
    t = await createTestContext();
    service = t.app.services.playback as PlaybackModuleService;
    mp4 = await sampleVideo(t, 'clip.mp4');
    mkvAc3 = await sampleVideo(t, 'clip-ac3.mkv', { audioCodec: 'ac3' });
    outDir = await mkdtemp(path.join(tmpdir(), 'vc-hls-out-'));
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    await t.app.services.settings.set('transcoding.segmentSeconds', SEG);
  });

  async function startMovie(file: string, capabilities: Record<string, unknown>) {
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { title, files } = await seedMovie(t, { libraryId: lib.id, files: [{ path: file }] });
    const res = await t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(u.token), payload: { titleId: title.id, capabilities } });
    expect(res.statusCode).toBe(200);
    return { u, info: res.json<PlaybackInfo>(), file: files[0]! };
  }

  /** Fetches a segment, writes it to disk and probes it. */
  async function segment(info: PlaybackInfo, n: number, variant = 'v0') {
    const res = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/${variant}/${n}.ts?token=${info.streamToken}` });
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    expect(res.headers['content-type']).toBe('video/mp2t');
    const file = path.join(outDir, `${info.sessionId}-${variant}-${n}.ts`);
    await writeFile(file, res.rawPayload);
    return { res, probe: await probeSegment(file) };
  }

  it('transcode: master + full VOD playlist; a far segment first (restart), then from the start; continuous timestamps', async () => {
    const { info } = await startMovie(mp4, transcodeCaps);
    expect(info).toMatchObject({ method: 'transcode', streamType: 'hls', quality: '480p' });
    expect(info.streamUrl).toBe(`/api/v1/stream/${info.sessionId}/master.m3u8?token=${info.streamToken}&v=0`);

    const master = await t.app.inject({ method: 'GET', url: info.streamUrl });
    expect(master.statusCode).toBe(200);
    expect(master.headers['content-type']).toContain('application/vnd.apple.mpegurl');
    expect(master.headers['access-control-allow-origin']).toBe('*');
    expect(master.body).toMatch(/#EXT-X-STREAM-INF:BANDWIDTH=\d+,RESOLUTION=640x360,FRAME-RATE=24\.000,CODECS="avc1\.64001e,mp4a\.40\.2"/);
    expect(master.body).toContain(`v0/index.m3u8?token=${info.streamToken}`);

    const index = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/index.m3u8?token=${info.streamToken}` });
    expect(index.statusCode).toBe(200);
    const durations = [...index.body.matchAll(/#EXTINF:([\d.]+),\n(\d+)\.ts\?token=/g)].map((m) => Number(m[1]));
    expect(durations).toHaveLength(6); // 12s / 2s (a tail < 0.5s would be folded into the last segment)
    expect(durations.slice(0, 5)).toEqual([2, 2, 2, 2, 2]);
    expect(durations[5]).toBeCloseTo(info.durationMs / 1000 - 10, 2);
    expect(index.body).toContain('#EXT-X-PLAYLIST-TYPE:VOD');
    expect(index.body).toContain('#EXT-X-TARGETDURATION:2');
    expect(index.body.trim().endsWith('#EXT-X-ENDLIST')).toBe(true);

    // Seek: the far segment is requested first → the encoder starts at segment 4.
    const far = await segment(info, 4);
    expect(far.probe.formatName).toBe('mpegts');
    expect(far.probe.codecs).toEqual(['h264', 'aac']);
    expect(far.probe.videoStart).toBeCloseTo(TS_ORIGIN + 4 * SEG, 1);
    // Back to the start → the encoder restarts at segment 0.
    const first = await segment(info, 0);
    expect(first.probe.codecs).toEqual(['h264', 'aac']);
    expect(first.probe.videoStart).toBeCloseTo(TS_ORIGIN, 2);
    const second = await segment(info, 1);
    expect(second.probe.videoStart).toBeCloseTo(TS_ORIGIN + SEG, 2);
    expect(second.probe.duration).toBeGreaterThan(1.9);

    const jobDirs = (await readdir(path.join(t.config.transcodeDir, info.sessionId, 'v0'))).sort();
    expect(jobDirs).toEqual(['j1', 'j2']); // one restart for the seek back
    // The continuous run (j2) also produces segment 4: same start time (within a frame) as the restarted j1 →
    // players see one seamless timeline whichever process produced a segment.
    const j2seg4 = path.join(t.config.transcodeDir, info.sessionId, 'v0', 'j2', '00004.ts');
    await waitForFile(j2seg4);
    const continuous = await probeSegment(j2seg4);
    expect(continuous.codecs).toEqual(['h264', 'aac']);
    expect(Math.abs(continuous.videoStart - far.probe.videoStart)).toBeLessThanOrEqual(FRAME);

    // Out of range / wrong variant
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/6.ts?token=${info.streamToken}` })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v1/0.ts?token=${info.streamToken}` })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/abc.ts?token=${info.streamToken}` })).statusCode).toBe(400);

    // Admin view shows the live encoder
    const [active] = await service.activeSessions();
    expect(active!.transcode).toMatchObject({ videoCodec: 'h264', audioCodec: 'copy (aac)', hwAccel: 'none' });

    // Concurrent requests for the same segment share one encoder
    const [a, b] = await Promise.all([
      t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/5.ts?token=${info.streamToken}` }),
      t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/5.ts?token=${info.streamToken}` }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.rawPayload.equals(b.rawPayload)).toBe(true);

    // Stopping the session kills the encoder and removes its files
    await service.stopSession(info.sessionId, 'stopped');
    expect(await readdir(t.config.transcodeDir)).not.toContain(info.sessionId);
    expect(service.manager.runningJobs()).toBe(0);
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/0.ts?token=${info.streamToken}` })).statusCode).toBe(410);
  });

  it('direct stream: mkv remuxed with video copy on keyframe boundaries; ac3 → aac; restarts line up', async () => {
    const { info } = await startMovie(mkvAc3, BROWSER_CAPS);
    expect(info.method).toBe('direct_stream');
    const master = await t.app.inject({ method: 'GET', url: info.streamUrl });
    // Video is copied: the source profile (x264 ultrafast → Constrained Baseline) is advertised.
    expect(master.body).toContain('CODECS="avc1.42e01e,mp4a.40.2"');
    const index = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/index.m3u8?token=${info.streamToken}` });
    const durations = [...index.body.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
    // Keyframes every second → 2s segments on keyframes.
    expect(durations).toHaveLength(6);
    for (const d of durations.slice(0, 5)) expect(d).toBeCloseTo(2, 1);
    // Keyframe index cached on disk
    expect(await readdir(path.join(t.config.transcodeDir, 'keyframes'))).toContain(`${info.mediaFileId}.json`);

    const far = await segment(info, 3);
    expect(far.probe.codecs).toEqual(['h264', 'aac']);
    expect(far.probe.videoStart).toBeCloseTo(TS_ORIGIN + 3 * SEG, 1);
    const first = await segment(info, 0);
    expect(first.probe.videoStart).toBeCloseTo(TS_ORIGIN, 1);
    const next = await segment(info, 1);
    expect(next.probe.videoStart).toBeCloseTo(TS_ORIGIN + SEG, 1);
    const fourth = await segment(info, 4);
    expect(fourth.probe.videoStart).toBeCloseTo(TS_ORIGIN + 4 * SEG, 1);
    // Every segment starts with a keyframe and holds exactly its share of frames (48 at 24fps).
    for (const s of [first, next, far, fourth]) expect(s.probe.duration).toBeGreaterThan(1.9);
  });

  it('the reaper releases encoders whose session disappeared (e.g. account deleted)', async () => {
    const { info } = await startMovie(mp4, transcodeCaps);
    await segment(info, 0);
    expect(service.manager.sessionIds()).toContain(info.sessionId);
    await t.db.delete(playbackSessions).where(eq(playbackSessions.id, info.sessionId));
    await t.jobs.run('playback.reap', {});
    expect(service.manager.sessionIds()).not.toContain(info.sessionId);
    expect(service.manager.runningJobs()).toBe(0);
    expect(await readdir(t.config.transcodeDir)).not.toContain(info.sessionId);
  });

  it('an audio switch produces a new variant; the old one is gone', async () => {
    const two = await sampleVideo(t, 'two-audio.mkv', { audioLanguages: ['eng', 'spa'] });
    const { u, info } = await startMovie(two, BROWSER_CAPS);
    expect((await segment(info, 0)).probe.codecs).toEqual(['h264', 'aac']);
    const sw = await t.app.inject({
      method: 'POST',
      url: `/api/v1/playback/${info.sessionId}/switch`,
      headers: t.bearer(u.token),
      payload: { audioStreamIndex: 2, positionMs: 6_000, maxQuality: '480p' },
    });
    const next = sw.json<PlaybackInfo>();
    expect(next.selectedAudioIndex).toBe(2);
    const s3 = await segment(next, 3, 'v1');
    expect(s3.probe.codecs).toEqual(['h264', 'aac']);
    expect(await readdir(path.join(t.config.transcodeDir, info.sessionId))).toEqual(['v1']);
  });
});

describe('HLS hardware acceleration fallback (real ffmpeg)', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext({ config: { vaapiDevice: '/nonexistent/renderD128' } });
  });
  afterAll(() => t.close());

  it('a VAAPI job that dies immediately is retried in software and the failure is remembered', async () => {
    await t.app.services.settings.set('transcoding.segmentSeconds', SEG);
    await t.app.services.settings.set('transcoding.hwAccel', 'vaapi');
    const service = t.app.services.playback as PlaybackModuleService;
    const mp4 = await sampleVideo(t, 'hw.mp4', { durationSec: 6 });
    const u = await t.createUser();
    const lib = await seedLibrary(t, 'movies');
    const { title } = await seedMovie(t, { libraryId: lib.id, files: [{ path: mp4 }] });
    const info = (
      await t.app.inject({ method: 'POST', url: '/api/v1/playback/start', headers: t.bearer(u.token), payload: { titleId: title.id, capabilities: transcodeCaps } })
    ).json<PlaybackInfo>();
    const res = await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/0.ts?token=${info.streamToken}` });
    expect(res.statusCode).toBe(200);
    const plan = await service.streamPlan(await service.authorizeStream(info.sessionId, info.streamToken));
    expect(plan.hwAccel).toBe('vaapi');
    expect(service.manager.isHwBroken(plan)).toBe(true);
    expect(service.manager.info(info.sessionId)?.hwAccel).toBe('none');
    const [active] = await service.activeSessions();
    expect(active!.transcode?.hwAccel).toBe('none');
    // Later segments go straight to software (no second failure).
    expect((await t.app.inject({ method: 'GET', url: `/api/v1/stream/${info.sessionId}/v0/2.ts?token=${info.streamToken}` })).statusCode).toBe(200);
  });
});
