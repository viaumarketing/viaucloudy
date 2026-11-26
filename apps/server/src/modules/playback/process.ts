import { execFile, spawn } from 'node:child_process';

/** Runs a short-lived ffmpeg/ffprobe command; rejects with the last stderr line on failure. */
export function runTool(
  bin: string,
  args: string[],
  opts: { timeoutMs?: number; maxBuffer?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: opts.timeoutMs ?? 120_000, killSignal: 'SIGKILL', maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { killed?: boolean };
          const last = String(stderr ?? '').trim().split('\n').filter(Boolean).at(-1);
          const msg = e.killed ? `${bin} timed out` : e.code === 'ENOENT' ? `${bin} not found` : (last ?? e.message);
          return reject(new Error(msg));
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/**
 * Streams a tool's stdout line by line (keyframe listings can be millions of lines for long files).
 * Resolves when the process exits successfully.
 */
export function streamToolLines(bin: string, args: string[], onLine: (line: string) => void, timeoutMs = 30 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let rest = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    timer.unref();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop() ?? '';
      for (const line of parts) if (line) onLine(line);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (rest) onLine(rest);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim().split('\n').at(-1) || `${bin} exited with ${code ?? signal}`));
    });
  });
}

/**
 * Counting semaphore for expensive background tools (keyframe scans, subtitle extraction): at most `limit` run at
 * once, the rest wait in FIFO order. A released slot is handed straight to the next waiter, so a newcomer can
 * never slip in between and exceed the limit.
 */
export class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.limit) this.active++;
    else await new Promise<void>((resolve) => this.queue.push(resolve));
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  /** Tasks running right now. */
  get running(): number {
    return this.active;
  }
}
