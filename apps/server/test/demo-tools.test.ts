import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import type { DemoMovie } from '../scripts/demo/catalog/types';
import { isStaleLock, withDirLock } from '../scripts/demo/lock';
import { ensureDemoMedia } from '../scripts/demo/media/generate';
import { probeFfmpeg } from '../scripts/demo/media/ffmpeg';
import { buildSrt } from '../scripts/demo/media/subtitles';
import { runLimited } from '../scripts/demo/util';

const exec = promisify(execFile);
const REPO_ROOT = path.resolve(__dirname, '../../..');
const DEV_STACK = path.join(REPO_ROOT, 'scripts/dev-stack.sh');

describe('runLimited', () => {
  it('never runs more than the limit at once', async () => {
    let active = 0;
    let peak = 0;
    await runLimited([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(peak).toBe(3);
  });

  it('stops starting work after a failure and waits for the work in flight before rejecting', async () => {
    const started: number[] = [];
    let inFlight = 0;
    const run = runLimited([0, 1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      inFlight++;
      try {
        if (n === 0) throw new Error('boom');
        await new Promise((r) => setTimeout(r, 30));
      } finally {
        inFlight--;
      }
    });
    await expect(run).rejects.toThrow('boom');
    // Item 1 was already running when 0 failed; nothing after it was started, and it finished first.
    expect(started).toEqual([0, 1]);
    expect(inFlight).toBe(0);
  });

  it('handles an empty list', async () => {
    await expect(runLimited([], 4, async () => undefined)).resolves.toBeUndefined();
  });
});

describe('demo media lock', () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
  const tempDir = async () => {
    const d = await mkdtemp(path.join(tmpdir(), 'viaucloudy-lock-'));
    dirs.push(d);
    return d;
  };

  it('never breaks the lock of a live process on this host, however old', () => {
    const owner = { pid: 123, host: 'here', startedAt: 0 };
    expect(isStaleLock(owner, 10 * 3_600_000, 60_000, 'here', () => true)).toBe(false);
    expect(isStaleLock(owner, 1000, 60_000, 'here', () => false)).toBe(true);
    // Another host's process cannot be probed: only age counts.
    expect(isStaleLock(owner, 30_000, 60_000, 'elsewhere', () => false)).toBe(false);
    expect(isStaleLock(owner, 61_000, 60_000, 'elsewhere', () => true)).toBe(true);
  });

  it('serializes holders and removes the lock afterwards', async () => {
    const lock = path.join(await tempDir(), '.generate.lock');
    const order: string[] = [];
    const hold = (name: string) =>
      withDirLock(lock, async () => {
        order.push(`${name}:in`);
        await new Promise((r) => setTimeout(r, 50));
        order.push(`${name}:out`);
      });
    // Same process: the second caller sees a live owner and waits for the release.
    await Promise.all([hold('a'), new Promise((r) => setTimeout(r, 10)).then(() => hold('b'))]);
    expect(order).toEqual(['a:in', 'a:out', 'b:in', 'b:out']);
    await expect(stat(lock)).rejects.toThrow();
  });

  it('takes over a lock left by a dead process', async () => {
    const lock = path.join(await tempDir(), '.generate.lock');
    await mkdir(lock);
    // pid 2^22 + 1 is above Linux's pid_max ceiling, so it is never a live process.
    await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: 4_194_305, host: hostname(), startedAt: Date.now() }));
    await expect(withDirLock(lock, async () => 'ran', { timeoutMs: 5000 })).resolves.toBe('ran');
  });

  it('does not delete a lock that another process re-took while it ran', async () => {
    const lock = path.join(await tempDir(), '.generate.lock');
    const other = JSON.stringify({ pid: process.pid + 1, host: 'another-host', startedAt: Date.now() });
    await withDirLock(lock, async () => {
      // Simulate our lock being broken and re-acquired by someone else in the meantime.
      await writeFile(path.join(lock, 'owner.json'), other);
    });
    expect(await readFile(path.join(lock, 'owner.json'), 'utf8')).toBe(other);
  });
});

describe('buildSrt', () => {
  it('writes a cue every 4 s, and at least the title cue for very short clips', () => {
    expect(buildSrt({ language: 'eng', durationSec: 20, title: 'T' }).match(/-->/g)).toHaveLength(5);
    expect(buildSrt({ language: 'spa', durationSec: 2, title: 'Tiny' })).toBe('1\n00:00:00,000 --> 00:00:01,900\nTiny [ES]\n');
  });
});

describe('demo media cache', () => {
  const movie: DemoMovie = {
    slug: 'tin-lantern',
    title: 'Tin Lantern',
    year: 2020,
    releaseDate: '2020-01-01',
    tagline: 'Test',
    overview: 'A fictional test clip.',
    genres: ['Drama'],
    contentRating: 'PG',
    originalLanguage: 'en',
    countries: ['US'],
    studios: ['Test'],
    popularity: 1,
    voteAverage: 7,
    voteCount: 1,
    palette: { base: '#07090F', from: '#4C8DFF', to: '#9B6BFF', accent: '#FFD166' },
    motif: 'orbs',
    credits: [],
    addedDaysAgo: 1,
    runtimeMinutes: 90,
    media: { container: 'mp4', video: 'h264', width: 160, height: 90, durationSec: 2, audio: ['eng'], sidecarSubtitles: [{ tag: 'en' }] },
  };
  let dir: string;
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('re-makes a clip encoded without captions once ffmpeg can draw them, and only then', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'viaucloudy-media-'));
    const real = await probeFfmpeg();
    const noText = async () => ({ ...real, drawtext: false });
    const run = (probe?: typeof probeFfmpeg) => ensureDemoMedia({ movies: [movie], shows: [] }, dir, { probe });

    expect(await run(noText)).toMatchObject({ files: 2, generated: 2 });
    const manifest = JSON.parse(await readFile(path.join(dir, '.viaucloudy-demo-media.json'), 'utf8')) as { files: Record<string, string> };
    expect(Object.values(manifest.files).filter((v) => v.endsWith('+degraded'))).toHaveLength(1); // the clip, not the .srt
    // Same ffmpeg: nothing to gain, the cached clip stays.
    expect(await run(noText)).toMatchObject({ generated: 0, reused: 2 });
    // ffmpeg can draw text now (as on this machine): only the clip is made again, then it is cached for good.
    if (real.drawtext && real.fontFile) {
      expect(await run()).toMatchObject({ generated: 1, reused: 1 });
      expect(await run()).toMatchObject({ generated: 0, reused: 2 });
    }
  }, 60_000);
});

describe('dev-stack.sh', () => {
  const name = `seedtest_vitest_${process.pid}`;
  const stateDir = `/tmp/viaucloudy-stack-${name}`;
  afterAll(() => rm(stateDir, { recursive: true, force: true }));

  it('documents every command', async () => {
    const { stdout } = await exec('bash', [DEV_STACK, 'help']);
    for (const cmd of ['up', 'down', 'status', 'seed', 'check', 'list']) expect(stdout).toContain(`dev-stack.sh ${cmd}`);
  });

  it('refuses a state dir other users can write to (its stack.env is sourced)', async () => {
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, 'stack.env'), 'SERVER_PORT=1\n');
    await chmod(stateDir, 0o777);
    const res = await exec('bash', [DEV_STACK, 'status'], { env: { ...process.env, STACK_NAME: name } }).then(
      () => ({ code: 0, stderr: '' }),
      (err: { code: number; stderr: string }) => err,
    );
    expect(res.code).toBe(1);
    expect(res.stderr).toContain('refusing to use');
    await chmod(stateDir, 0o700);
    const ok = await exec('bash', [DEV_STACK, 'status'], { env: { ...process.env, STACK_NAME: name } }).catch((err: { code: number; stdout: string }) => err);
    // Trusted again: status runs (and reports the stack as stopped, exit 3).
    expect(ok).toMatchObject({ code: 3 });
    expect((ok as { stdout: string }).stdout).toContain('server    stopped');
  });

  it('rejects unsafe stack names', async () => {
    const res = await exec('bash', [DEV_STACK, 'status'], { env: { ...process.env, STACK_NAME: '../etc' } }).catch((err: { code: number; stderr: string }) => err);
    expect(res).toMatchObject({ code: 1 });
    expect((res as { stderr: string }).stderr).toContain('STACK_NAME may only contain');
  });
});
