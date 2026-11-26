/**
 * In-memory sliding-window failure counter (e.g. wrong profile PINs). The server is a single process on the
 * NAS, so memory is the right home for this: it is cheap, needs no table, and a restart merely resets the
 * window — which still keeps brute force of a 4-digit PIN impractical (5 tries / 15 min ≈ 480 tries per day).
 */
export class FailureThrottle {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  private recent(key: string, now: number): number[] {
    const list = (this.failures.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  /** Seconds until another attempt is allowed, or 0 when not blocked. */
  retryAfterSeconds(key: string, now = Date.now()): number {
    const list = this.recent(key, now);
    if (list.length < this.maxFailures) return 0;
    // Blocked until the oldest failure that still counts falls out of the window.
    const oldest = list[list.length - this.maxFailures]!;
    return Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
  }

  /**
   * Starts an attempt: returns the seconds to wait when blocked, otherwise counts this attempt as a failure
   * *up front* and returns 0 — call `reset(key)` once it turns out to be correct. Counting before the (async)
   * verification matters: if failures were only recorded after verifying, any number of concurrent guesses
   * could pass the check while the first ones are still being verified. The check + record is synchronous, so
   * at most `maxFailures` attempts are ever in flight per key.
   */
  begin(key: string, now = Date.now()): number {
    const wait = this.retryAfterSeconds(key, now);
    if (wait > 0) return wait;
    this.fail(key, now);
    return 0;
  }

  fail(key: string, now = Date.now()): void {
    const list = this.recent(key, now);
    list.push(now);
    this.failures.set(key, list);
    if (this.failures.size > this.maxKeys) this.prune(now);
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private prune(now: number): void {
    for (const key of [...this.failures.keys()]) this.recent(key, now);
  }
}
