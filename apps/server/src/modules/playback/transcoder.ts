import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readdir, readFile, rm, rmdir, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { ErrorCodes } from '@viaucloudy/contracts';
import { AppError, errors } from '../../lib/errors';
import type { AudioPlan, HlsSegmentFormat, VideoPlan } from './decision';
import { buildRemuxArgs, buildTranscodeArgs, INIT_SEGMENT_FILE, outputCodec, segmentFileName, type FfmpegFeatures, type HwAccel } from './ffmpeg-args';
import { parseProgressSpeed, parseSegmentList, type Segment } from './hls';
import { runTool } from './process';

/**
 * HLS transcoder manager: one ffmpeg process ("job") per playback session at a time, producing MPEG-TS segments
 * on demand into TRANSCODE_DIR/<sessionId>/<variant>/j<n>/.
 *
 *  - A requested segment that is already done is served immediately.
 *  - A segment a few segments ahead of the running encoder is waited for (polling, `waitTimeoutMs`).
 *  - Anything else (seek) kills the encoder and restarts it at that segment (`-ss` + `-start_number`); the
 *    ffmpeg-args timeline contract makes restarted output line up exactly with the playlist.
 *  - Encoders running far ahead of the player are paused (SIGSTOP) and resumed when the player catches up;
 *    idle encoders (paused playback, closed player) are killed; old segments behind the playhead are pruned.
 *  - Disk use per stream stays bounded however the player seeks: a replaced encoder's folder keeps only the
 *    segments around the new playhead (everything else is deleted), duplicates a new encoder writes of segments
 *    that are already on disk are deleted at once, leftovers far ahead of the playhead are pruned, encoders are
 *    re-checked against the throttle every 200 ms (a fast remux would otherwise run 100+ segments ahead
 *    between checks), restarts are capped per minute, and no encoder starts while the disk is nearly full.
 *  - A hardware-accelerated job that dies before producing anything is retried in software, and that
 *    (accelerator, output codec, source codec, pipeline) combination is remembered as broken for the lifetime of
 *    the process. HEVC is never encoded in software: an HEVC stream falls back to H.264, which is only possible
 *    before it delivered anything (a player cannot switch codecs mid-stream) — afterwards the request fails with
 *    `transcode_failed` and the client starts a new session (which then gets H.264).
 *  - fMP4 streams (`segmentFormat: 'fmp4'`, HEVC for Apple players / browsers) also serve `init.mp4`: every job
 *    writes an identical one (same encoder settings), the first one produced is kept for the whole stream.
 */

export interface StreamPlan {
  sessionId: string;
  generation: number;
  /** Path segment in URLs, e.g. "v0". */
  variant: string;
  mode: 'transcode' | 'remux';
  input: string;
  sourceContainer: string;
  segments: Segment[];
  segmentSeconds: number;
  video: VideoPlan;
  audio: AudioPlan | null;
  /** Configured accelerator (transcode only). */
  hwAccel: HwAccel;
  preset: string;
  /** Segment container (transcode only; remuxes are always MPEG-TS). Default `mpegts`. */
  segmentFormat?: HlsSegmentFormat;
  /** Where a stream starts when its init segment is asked for before any segment (the session's start position). */
  initialSegment?: number;
}

interface Job {
  seq: number;
  proc: ChildProcess;
  startSegment: number;
  dir: string;
  listFile: string;
  hwAccel: HwAccel;
  /** Video codec this job encodes (`copy` for remuxes). */
  codec: 'h264' | 'hevc' | 'copy';
  /** Highest segment index this job has completed (startSegment - 1 before the first). */
  highest: number;
  exited: boolean;
  exitCode: number | null;
  /** Killed by the manager (seek restart, idle, session end) — not a failure. */
  killed: boolean;
  paused: boolean;
  stderr: string;
  speed: number | null;
  startedAt: number;
  exit: Promise<void>;
}

interface StreamState {
  plan: StreamPlan;
  dir: string;
  ready: Map<number, string>;
  job: Job | null;
  jobSeq: number;
  lastRequested: number;
  lastRequestAt: number;
  /** Requests currently waiting for a segment (an encoder with waiters is never idle). */
  waiters: number;
  /** Serialises restart decisions for this stream. */
  lock: Promise<unknown>;
  refreshing: Promise<void> | null;
  /**
   * Set when the stream is dropped (session stopped, newer generation, shutdown). A restart that was already in
   * flight checks it right before spawning, so no ffmpeg is ever started for a stream nobody tracks any more.
   */
  closed: boolean;
  /** fMP4: the init segment kept for this stream (null until a job produced one). */
  init: string | null;
  /** A segment or the init segment was handed to the player: the output codec may no longer change. */
  delivered: boolean;
  /** Start times of the recent encoder (re)starts (restart rate cap). */
  restarts: number[];
}

export interface TranscodeManagerOptions {
  transcodeDir: string;
  ffmpegPath: string;
  vaapiDevice: string;
  log: FastifyBaseLogger;
  /** How long a segment request may wait for the encoder. */
  waitTimeoutMs?: number;
  /** Requests at most this many segments ahead of the encoder wait instead of restarting it. */
  waitWindowSegments?: number;
  /** Pause the encoder when it is this many segments ahead of the player's last request (0 = never). */
  throttleAheadSegments?: number;
  /** Keep this many segments behind the playhead on disk (older ones are deleted). */
  keepBehindSegments?: number;
  /** Kill an encoder that has not been asked for a segment for this long. */
  idleKillMs?: number;
  pollMs?: number;
  /** Encoder (re)starts allowed per stream and minute (seeks); more answer 503 `segment_not_ready`. */
  maxRestartsPerMinute?: number;
  /**
   * Refuse to start an encoder (503 `transcode_limit_reached`) when the transcode folder's filesystem has less
   * free space than this, or than `minFreeRatio` of its size if that is smaller. 0 disables the check.
   */
  minFreeBytes?: number;
  /** See `minFreeBytes` (default 5%). */
  minFreeRatio?: number;
}

const UUID_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Throttle checks run this often; the rest of the housekeeping every HOUSEKEEPING_EVERY ticks (1 s). */
const TICK_MS = 200;
const HOUSEKEEPING_EVERY = 5;
const RESTART_WINDOW_MS = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The encoder this request waited for was replaced (seek, switch, session end): players simply retry. */
const superseded = () => new AppError(503, ErrorCodes.segmentNotReady, 'The stream was repositioned, retry the segment');
const formatOf = (plan: Pick<StreamPlan, 'mode' | 'segmentFormat'>): HlsSegmentFormat =>
  plan.mode === 'transcode' && plan.segmentFormat === 'fmp4' ? 'fmp4' : 'mpegts';

export class TranscodeManager {
  private streams = new Map<string, StreamState>();
  private hwFailures = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private ticks = 0;
  private lowDiskLoggedAt = 0;
  /** Housekeeping can take longer than its 1s interval (kills wait for exit); never run two at once. */
  private ticking = false;
  private featuresPromise: Promise<FfmpegFeatures> | null = null;
  private closed = false;
  private readonly o: Required<Omit<TranscodeManagerOptions, 'log'>> & { log: FastifyBaseLogger };

  constructor(opts: TranscodeManagerOptions) {
    this.o = {
      waitTimeoutMs: 20_000,
      waitWindowSegments: 3,
      throttleAheadSegments: 30,
      keepBehindSegments: 30,
      idleKillMs: 90_000,
      pollMs: 100,
      maxRestartsPerMinute: 30,
      minFreeBytes: 1024 ** 3,
      minFreeRatio: 0.05,
      ...opts,
    };
  }

  /** ffmpeg build features (probed once). */
  features(): Promise<FfmpegFeatures> {
    this.featuresPromise ??= runTool(this.o.ffmpegPath, ['-hide_banner', '-filters'], { timeoutMs: 15_000 })
      .then(({ stdout }) => ({ zscale: /\bzscale\b/.test(stdout) }))
      .catch((err) => {
        this.o.log.warn({ err }, 'could not list ffmpeg filters; assuming no zscale');
        return { zscale: false };
      });
    return this.featuresPromise;
  }

  /** Number of sessions with a live encoder process. */
  runningJobs(): number {
    let n = 0;
    for (const s of this.streams.values()) if (s.job && !s.job.exited) n++;
    return n;
  }

  /** Live info for the admin "now playing" view. */
  info(sessionId: string): { hwAccel: HwAccel; videoCodec: Job['codec']; speed: number | null; running: boolean; paused: boolean } | null {
    const s = this.streams.get(sessionId);
    if (!s?.job) return null;
    return { hwAccel: s.job.hwAccel, videoCodec: s.job.codec, speed: s.job.speed, running: !s.job.exited, paused: s.job.paused };
  }

  /** True when this (accelerator, codec, pipeline) combination failed before and software is used instead. */
  isHwBroken(plan: Pick<StreamPlan, 'hwAccel' | 'video'>): boolean {
    return this.hwFailures.has(this.hwKey(plan));
  }

  /** Sessions the manager holds state for (the reaper releases those whose session is gone). */
  sessionIds(): string[] {
    return [...this.streams.keys()];
  }

  private hwKey(plan: Pick<StreamPlan, 'hwAccel' | 'video'>): string {
    const sw = plan.video.toneMap || plan.video.burnInSubtitleIndex !== null || plan.video.deinterlace;
    return `${plan.hwAccel}|${outputCodec(plan.video, plan.hwAccel)}|${plan.video.sourceCodec ?? '?'}|${sw ? 'sw-filters' : 'gpu'}`;
  }

  /** Path of segment `index`, producing it if needed. Throws AppError (404 / 500 / 503). */
  async getSegment(plan: StreamPlan, index: number): Promise<string> {
    if (this.closed) throw new AppError(503, ErrorCodes.segmentNotReady, 'Server is shutting down');
    if (!Number.isInteger(index) || index < 0 || index >= plan.segments.length) throw errors.notFound('Segment');
    const stream = await this.ensureStream(plan);
    stream.lastRequested = index;
    stream.lastRequestAt = Date.now();
    const deadline = Date.now() + this.o.waitTimeoutMs;

    for (let attempt = 0; ; attempt++) {
      const job = await this.withLock(stream, async () => {
        if (stream.closed) throw superseded();
        await this.refresh(stream);
        if (stream.ready.has(index)) return null;
        const current = stream.job;
        const window = this.o.waitWindowSegments;
        if (current && !current.exited && index > current.highest && index >= current.startSegment && index <= current.highest + window) {
          if (current.paused) this.resume(current);
          return current;
        }
        return this.restart(stream, index);
      });
      if (job === null) return this.deliver(stream, index);

      stream.waiters++;
      let outcome: Awaited<ReturnType<TranscodeManager['waitFor']>>;
      try {
        outcome = await this.waitFor(stream, job, index, deadline);
      } finally {
        stream.waiters--;
        stream.lastRequestAt = Date.now();
      }
      if (outcome === 'ready') return this.deliver(stream, index);
      if (outcome === 'timeout') {
        throw new AppError(503, ErrorCodes.segmentNotReady, `Segment ${index} is not ready yet, retry shortly`);
      }
      if (outcome === 'superseded') {
        // Another request (seek / quality switch) restarted the encoder elsewhere; the player has moved on.
        throw superseded();
      }
      if (outcome === 'ended') throw errors.notFound('Segment');
      // outcome === 'failed'
      if (job.hwAccel !== 'none' && job.highest < job.startSegment) {
        this.hwFailures.add(this.hwKey(plan));
        this.o.log.warn(
          { sessionId: plan.sessionId, hwAccel: job.hwAccel, codec: plan.video.sourceCodec, stderr: job.stderr.slice(-1000) },
          'hardware transcode failed; falling back to software',
        );
        continue; // the next restart resolves to software
      }
      if (attempt >= 1 || Date.now() > deadline) {
        this.o.log.error({ sessionId: plan.sessionId, segment: index, code: job.exitCode, stderr: job.stderr.slice(-2000) }, 'ffmpeg failed');
        throw new AppError(500, ErrorCodes.transcodeFailed, 'The stream could not be produced');
      }
    }
  }

  /**
   * Path of the fMP4 init segment (`init.mp4`). When no encoder has produced one yet, an encoder is started at
   * the segment the player is about to need (the running encoder's first segment, else the stream's start).
   */
  async getInitSegment(plan: StreamPlan): Promise<string> {
    if (this.closed) throw new AppError(503, ErrorCodes.segmentNotReady, 'Server is shutting down');
    if (formatOf(plan) !== 'fmp4') throw errors.notFound('Init segment');
    const stream = await this.ensureStream(plan);
    stream.lastRequestAt = Date.now();
    if (!stream.init) {
      const running = stream.job && !stream.job.exited ? stream.job : null;
      const last = Math.max(0, plan.segments.length - 1);
      const first = running ? running.startSegment : stream.jobSeq === 0 ? (plan.initialSegment ?? 0) : stream.lastRequested;
      await this.getSegment(plan, Math.min(Math.max(0, first), last));
      await this.refresh(stream);
    }
    if (!stream.init) throw new AppError(503, ErrorCodes.segmentNotReady, 'The stream is starting, retry shortly');
    stream.delivered = true;
    return stream.init;
  }

  /** Kill the encoder of a session and delete its files. */
  async stopSession(sessionId: string): Promise<void> {
    const s = this.streams.get(sessionId);
    this.streams.delete(sessionId);
    if (s) s.closed = true;
    if (s?.job) await this.kill(s.job);
    await rm(path.join(this.o.transcodeDir, sessionId), { recursive: true, force: true }).catch(() => {});
    this.updateTimer();
  }

  /** Kill everything (app shutdown). */
  async stopAll(): Promise<void> {
    this.closed = true;
    const ids = [...this.streams.keys()];
    await Promise.all(ids.map((id) => this.stopSession(id)));
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Startup: remove session folders left behind by a previous run (crash / kill -9). */
  async cleanupLeftovers(): Promise<number> {
    let removed = 0;
    let entries: string[] = [];
    try {
      entries = await readdir(this.o.transcodeDir);
    } catch {
      return 0;
    }
    for (const name of entries) {
      if (!UUID_DIR.test(name) || this.streams.has(name)) continue;
      await rm(path.join(this.o.transcodeDir, name), { recursive: true, force: true }).catch(() => {});
      removed++;
    }
    return removed;
  }

  // ----------------------------------------------------------------------------------------------------------

  private async ensureStream(plan: StreamPlan): Promise<StreamState> {
    const existing = this.streams.get(plan.sessionId);
    if (existing && existing.plan.generation === plan.generation) return existing;
    // A request that read the session just before a switch must not tear down the newer variant (ping-pong).
    if (existing && existing.plan.generation > plan.generation) throw errors.notFound('Variant');
    if (existing) {
      // Audio/subtitle/quality switch: drop the previous variant entirely.
      this.streams.delete(plan.sessionId);
      existing.closed = true;
      if (existing.job) await this.kill(existing.job);
      await rm(existing.dir, { recursive: true, force: true }).catch(() => {});
    }
    const state: StreamState = {
      plan,
      dir: path.join(this.o.transcodeDir, plan.sessionId, plan.variant),
      ready: new Map(),
      job: null,
      jobSeq: 0,
      lastRequested: 0,
      lastRequestAt: Date.now(),
      waiters: 0,
      lock: Promise.resolve(),
      refreshing: null,
      closed: false,
      init: null,
      delivered: false,
      restarts: [],
    };
    // Another request may have created it while we were killing the previous variant.
    const raced = this.streams.get(plan.sessionId);
    if (raced && raced.plan.generation === plan.generation) return raced;
    if (raced && raced.plan.generation > plan.generation) throw errors.notFound('Variant');
    if (this.closed) throw new AppError(503, ErrorCodes.segmentNotReady, 'Server is shutting down');
    if (raced) {
      raced.closed = true;
      if (raced.job) void this.kill(raced.job);
    }
    this.streams.set(plan.sessionId, state);
    this.updateTimer();
    return state;
  }

  private withLock<T>(stream: StreamState, fn: () => Promise<T>): Promise<T> {
    const run = stream.lock.then(fn, fn);
    stream.lock = run.catch(() => {});
    return run;
  }

  /** The ready segment's path, handed to the player. */
  private deliver(stream: StreamState, index: number): string {
    const p = stream.ready.get(index);
    if (!p) throw new AppError(503, ErrorCodes.segmentNotReady, `Segment ${index} is not ready yet, retry shortly`);
    stream.delivered = true;
    return p;
  }

  private resolveHw(plan: StreamPlan): HwAccel {
    if (plan.mode !== 'transcode' || plan.hwAccel === 'none') return 'none';
    return this.hwFailures.has(this.hwKey(plan)) ? 'none' : plan.hwAccel;
  }

  /** Kill the current job (if any) and start a new one at `index`. Caller holds the stream lock. */
  private async restart(stream: StreamState, index: number): Promise<Job> {
    const now = Date.now();
    stream.restarts = stream.restarts.filter((t) => t > now - RESTART_WINDOW_MS);
    if (stream.restarts.length >= this.o.maxRestartsPerMinute) {
      // Every restart re-reads the source and writes a fresh run of segments: a seek storm is throttled.
      throw new AppError(503, ErrorCodes.segmentNotReady, 'Too many seeks in a short time, retry shortly');
    }
    await this.assertDiskSpace();
    stream.restarts.push(now);
    const previous = stream.job;
    if (previous) {
      await this.kill(previous);
      await this.retireJob(stream, previous, index);
    }
    const plan = stream.plan;
    const seq = ++stream.jobSeq;
    const dir = path.join(stream.dir, `j${seq}`);
    await mkdir(dir, { recursive: true });
    const listFile = 'segments.csv';
    let args: string[];
    let hwAccel: HwAccel = 'none';
    let codec: Job['codec'] = 'copy';
    if (plan.mode === 'transcode') {
      const resolvedHw = this.resolveHw(plan);
      if (outputCodec(plan.video, resolvedHw) !== plan.video.codec && stream.delivered) {
        // The hardware HEVC encoder failed after the player already got HEVC: H.264 cannot follow mid-stream.
        this.o.log.error({ sessionId: plan.sessionId, hwAccel: plan.hwAccel }, 'hardware HEVC encoder failed mid-stream; the client must restart playback');
        throw new AppError(500, ErrorCodes.transcodeFailed, 'The stream could not be produced, start playback again');
      }
      const built = buildTranscodeArgs({
        input: plan.input,
        sourceContainer: plan.sourceContainer,
        outputDir: dir,
        startSegment: index,
        segmentSeconds: plan.segmentSeconds,
        video: plan.video,
        audio: plan.audio,
        hwAccel: resolvedHw,
        vaapiDevice: this.o.vaapiDevice,
        preset: plan.preset,
        features: await this.features(),
        segmentFormat: formatOf(plan),
      });
      args = built.args;
      hwAccel = built.hwAccel;
      codec = built.codec;
    } else {
      args = buildRemuxArgs({
        input: plan.input,
        outputDir: dir,
        startSegment: index,
        segmentStarts: plan.segments.map((s) => s.start),
        audio: plan.audio,
        listFile,
      });
    }

    // The awaits above (kill, mkdir, feature probe) may have raced with stopSession / a generation switch /
    // shutdown. Spawning now would leave an encoder nobody tracks (it would run to the end of the file), so bail
    // out instead. No await between this check and spawn() → the check cannot go stale.
    if (stream.closed || this.closed || this.streams.get(plan.sessionId) !== stream) {
      // Undo our mkdir: the variant folder, and the session folder when nothing else lives in it any more.
      await rm(stream.dir, { recursive: true, force: true }).catch(() => {});
      await rmdir(path.dirname(stream.dir)).catch(() => {});
      throw superseded();
    }
    const proc = spawn(this.o.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let resolveExit!: () => void;
    const job: Job = {
      seq,
      proc,
      startSegment: index,
      dir,
      listFile,
      hwAccel,
      codec,
      highest: index - 1,
      exited: false,
      exitCode: null,
      killed: false,
      paused: false,
      stderr: '',
      speed: null,
      startedAt: Date.now(),
      exit: new Promise<void>((r) => (resolveExit = r)),
    };
    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      const speed = parseProgressSpeed(chunk);
      if (speed !== null) job.speed = speed;
    });
    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      job.stderr = (job.stderr + chunk).slice(-8000);
    });
    const finish = (code: number | null) => {
      if (job.exited) return;
      job.exited = true;
      job.exitCode = code;
      job.paused = false;
      resolveExit();
    };
    proc.on('error', (err) => {
      job.stderr += `\n${err.message}`;
      finish(-1);
    });
    proc.on('close', (code) => finish(code));
    stream.job = job;
    this.o.log.debug({ sessionId: plan.sessionId, segment: index, mode: plan.mode, hwAccel, codec }, 'ffmpeg started');
    return job;
  }

  /**
   * After a seek replaced `job`: keeps only its segments around the new playhead (`index`) that the player may
   * still ask for, and deletes everything else in its folder (other segments, half-written files, the
   * segment list) — the folder itself once nothing in it is referenced any more.
   */
  private async retireJob(stream: StreamState, job: Job, index: number): Promise<void> {
    const lo = index - this.o.keepBehindSegments;
    const hi = index + this.o.throttleAheadSegments + this.o.waitWindowSegments;
    const keep = new Set<string>();
    for (const [n, file] of stream.ready) {
      if (path.dirname(file) !== job.dir) continue;
      if (n < lo || n > hi) stream.ready.delete(n);
      else keep.add(path.basename(file));
    }
    if (stream.init && path.dirname(stream.init) === job.dir) keep.add(path.basename(stream.init));
    let names: string[];
    try {
      names = await readdir(job.dir);
    } catch {
      return;
    }
    await Promise.all(names.filter((name) => !keep.has(name)).map((name) => rm(path.join(job.dir, name), { force: true }).catch(() => {})));
    if (keep.size === 0) await rmdir(job.dir).catch(() => {});
  }

  /** 503 `transcode_limit_reached` when the transcode folder's filesystem is (nearly) full. */
  private async assertDiskSpace(): Promise<void> {
    if (this.o.minFreeBytes <= 0) return;
    let fs: { bavail: number; blocks: number; bsize: number };
    try {
      fs = await statfs(this.o.transcodeDir);
    } catch {
      return; // not created yet (first stream) or not supported: nothing to measure
    }
    const free = fs.bavail * fs.bsize;
    const threshold = Math.min(this.o.minFreeBytes, this.o.minFreeRatio * fs.blocks * fs.bsize);
    if (free >= threshold) return;
    if (Date.now() - this.lowDiskLoggedAt > 60_000) {
      this.lowDiskLoggedAt = Date.now();
      this.o.log.error({ transcodeDir: this.o.transcodeDir, freeBytes: free }, 'transcode folder is almost full; refusing to start encoders');
    }
    throw new AppError(503, ErrorCodes.transcodeLimitReached, 'The server is low on disk space for streaming. Please try again later.');
  }

  private async kill(job: Job): Promise<void> {
    if (job.exited) return;
    job.killed = true;
    try {
      job.proc.kill('SIGKILL'); // also terminates a SIGSTOPped process
    } catch {
      /* already gone */
    }
    await Promise.race([job.exit, sleep(5_000)]);
  }

  private pause(job: Job): void {
    if (job.exited || job.paused) return;
    try {
      job.proc.kill('SIGSTOP');
      job.paused = true;
    } catch {
      /* platform without job control signals */
    }
  }

  private resume(job: Job): void {
    if (job.exited || !job.paused) return;
    try {
      job.proc.kill('SIGCONT');
    } catch {
      /* ignore */
    }
    job.paused = false;
  }

  /** Record segments the current job has completed. Concurrent callers share one scan. */
  private refresh(stream: StreamState): Promise<void> {
    stream.refreshing ??= this.scan(stream).finally(() => {
      stream.refreshing = null;
    });
    return stream.refreshing;
  }

  private async scan(stream: StreamState): Promise<void> {
    const job = stream.job;
    if (!job) return;
    if (stream.plan.mode === 'remux') {
      // The segment muxer appends a csv line once a segment is closed.
      let csv = '';
      try {
        csv = await readFile(path.join(job.dir, job.listFile), 'utf8');
      } catch {
        return;
      }
      for (const n of parseSegmentList(csv)) {
        this.record(stream, n, path.join(job.dir, segmentFileName(n)));
        if (n > job.highest) job.highest = n;
      }
      this.throttle(stream, job);
      return;
    }
    // hls muxer + temp_file: a segment file only appears (rename) once complete, in order.
    const format = formatOf(stream.plan);
    for (;;) {
      const n = job.highest + 1;
      if (n >= stream.plan.segments.length + 1) break;
      const file = path.join(job.dir, segmentFileName(n, format));
      try {
        await stat(file);
      } catch {
        break;
      }
      this.record(stream, n, file);
      job.highest = n;
    }
    this.throttle(stream, job);
    // The muxer writes init.mp4 before it completes the first segment.
    if (format === 'fmp4' && !stream.init && job.highest >= job.startSegment) {
      const init = path.join(job.dir, INIT_SEGMENT_FILE);
      if (await stat(init).then(() => true, () => false)) stream.init = init;
    }
  }

  /**
   * Records a completed segment. The first completed copy stays authoritative (stable answers for concurrent
   * requests); a later encoder's copy of the same segment (it restarted before a segment already on disk) is
   * deleted right away, so seeking back and forth cannot pile up duplicates.
   */
  private record(stream: StreamState, n: number, file: string): void {
    const existing = stream.ready.get(n);
    if (existing === undefined) stream.ready.set(n, file);
    else if (existing !== file) void rm(file, { force: true }).catch(() => {});
  }

  /** Pauses an encoder as soon as it is too far ahead of the player (checked on every scan, not just per second). */
  private throttle(stream: StreamState, job: Job): void {
    if (this.o.throttleAheadSegments <= 0 || job.exited || job.paused || stream.job !== job) return;
    if (job.highest - stream.lastRequested > this.o.throttleAheadSegments) this.pause(job);
  }

  private async waitFor(stream: StreamState, job: Job, index: number, deadline: number): Promise<'ready' | 'timeout' | 'superseded' | 'ended' | 'failed'> {
    for (;;) {
      await this.refresh(stream);
      if (stream.ready.has(index)) return 'ready';
      if (stream.job !== job || this.streams.get(stream.plan.sessionId) !== stream) return 'superseded';
      if (job.exited) {
        // Pick up segments written just before exit.
        await this.refresh(stream);
        if (stream.ready.has(index)) return 'ready';
        if (job.killed) return 'superseded';
        return job.exitCode === 0 ? 'ended' : 'failed';
      }
      if (Date.now() > deadline) return 'timeout';
      await Promise.race([sleep(this.o.pollMs), job.exit]);
    }
  }

  private updateTimer(): void {
    if (this.streams.size > 0 && !this.timer && !this.closed) {
      this.timer = setInterval(() => void this.tick(), TICK_MS);
      this.timer.unref();
    } else if (this.streams.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Every tick: catch up with running encoders (throttle); every second: housekeeping. */
  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (++this.ticks % HOUSEKEEPING_EVERY === 0) {
        await this.housekeeping();
      } else {
        for (const stream of [...this.streams.values()]) {
          const job = stream.job;
          if (!stream.closed && job && !job.exited && !job.paused) await this.refresh(stream).catch(() => {});
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async housekeeping(): Promise<void> {
    const now = Date.now();
    for (const stream of [...this.streams.values()]) {
      if (stream.closed) continue;
      try {
        await this.refresh(stream);
        // Read the job after the await: a seek may have replaced it meanwhile.
        const job = stream.job;
        if (job && !job.exited && !stream.closed) {
          if (stream.waiters === 0 && now - stream.lastRequestAt > this.o.idleKillMs) {
            this.o.log.debug({ sessionId: stream.plan.sessionId }, 'killing idle encoder');
            await this.kill(job);
          } else if (this.o.throttleAheadSegments > 0) {
            const ahead = job.highest - stream.lastRequested;
            if (!job.paused && ahead > this.o.throttleAheadSegments) this.pause(job);
            else if (job.paused && ahead <= Math.floor(this.o.throttleAheadSegments / 2)) this.resume(job);
          }
        }
        // Behind the playhead: older than the keep window. Ahead of it: leftovers of replaced encoders beyond
        // what the player can ask for without a restart (the current encoder is bounded by the throttle).
        const floor = stream.lastRequested - this.o.keepBehindSegments;
        const ceiling = stream.lastRequested + this.o.throttleAheadSegments + this.o.waitWindowSegments;
        const currentDir = stream.job?.dir;
        const removals: Promise<void>[] = [];
        const oldDirs = new Set<string>();
        for (const [n, file] of stream.ready) {
          const dir = path.dirname(file);
          if (n < floor || (n > ceiling && dir !== currentDir)) {
            stream.ready.delete(n);
            removals.push(rm(file, { force: true }).catch(() => {}));
            if (dir !== currentDir) oldDirs.add(dir);
          }
        }
        if (removals.length) {
          await Promise.all(removals);
          // A replaced encoder's folder goes once its last kept segment did (fails while files remain).
          for (const dir of oldDirs) if (!stream.init || path.dirname(stream.init) !== dir) await rmdir(dir).catch(() => {});
        }
      } catch (err) {
        this.o.log.warn({ err, sessionId: stream.plan.sessionId }, 'transcoder housekeeping failed');
      }
    }
  }
}
