import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export interface LockOwner {
  pid: number;
  host: string;
  startedAt: number;
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * When may a lock be broken? A lock of this host is stale exactly when its process is gone (however long a live
 * owner takes, e.g. encoding on a slow machine). Liveness of another host's process cannot be checked, so its
 * lock counts as stale after `staleMs`.
 */
export function isStaleLock(owner: LockOwner, now: number, staleMs: number, host = hostname(), alive = isAlive): boolean {
  if (owner.host === host) return !alive(owner.pid);
  return now - owner.startedAt > staleMs;
}

/**
 * Cross-process lock on a directory (portable: `mkdir` is atomic everywhere). Several dev stacks share one demo
 * media cache; the lock makes the second one wait instead of encoding the same clips twice. A lock left behind
 * by a dead process is broken (see isStaleLock).
 */
export async function withDirLock<T>(
  lockDir: string,
  fn: () => Promise<T>,
  opts: { timeoutMs?: number; staleMs?: number; onWait?: (owner: LockOwner) => void } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 20 * 60_000;
  const staleMs = opts.staleMs ?? 30 * 60_000;
  const ownerFile = path.join(lockDir, 'owner.json');
  const started = Date.now();
  let warned = false;
  let me: LockOwner;
  await mkdir(path.dirname(lockDir), { recursive: true });
  for (;;) {
    try {
      await mkdir(lockDir);
      me = { pid: process.pid, host: hostname(), startedAt: Date.now() };
      await writeFile(ownerFile, JSON.stringify(me));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const owner = await readOwner(ownerFile);
    const stale = owner
      ? isStaleLock(owner, Date.now(), staleMs)
      : await olderThan(lockDir, 10_000); // owner.json not written yet: give the creator a moment
    if (stale) {
      await rm(lockDir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for lock ${lockDir}`);
    if (owner && !warned) {
      opts.onWait?.(owner);
      warned = true;
    }
    await sleep(500);
  }
  try {
    return await fn();
  } finally {
    // Only release our own lock: if it was broken and re-taken meanwhile, the new owner keeps it.
    const current = await readOwner(ownerFile);
    if (!current || (current.pid === me.pid && current.host === me.host && current.startedAt === me.startedAt)) {
      await rm(lockDir, { recursive: true, force: true });
    }
  }
}

async function readOwner(file: string): Promise<LockOwner | null> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { pid, host, startedAt } = value as Record<string, unknown>;
  return typeof pid === 'number' && typeof host === 'string' && typeof startedAt === 'number' ? { pid, host, startedAt } : null;
}

async function olderThan(dir: string, ms: number): Promise<boolean> {
  try {
    return Date.now() - (await stat(dir)).mtimeMs > ms;
  } catch {
    return false;
  }
}
