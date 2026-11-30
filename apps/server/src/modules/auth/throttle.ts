import { isIPv6 } from 'node:net';
import type { FastifyReply } from 'fastify';
import { errors } from '../../lib/errors';

/**
 * In-memory sliding-window failure counter (wrong profile PINs, wrong passwords, …). The server is a single
 * process on the NAS, so memory is the right home for the short windows: it is cheap and needs no table. A
 * restart resets these windows, so limits that must survive one (the daily profile-PIN cap) are kept in the
 * database instead (see `pinDailyCapWait` in routes.ts).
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

  /** Forgets every key (tests). */
  clear(): void {
    this.failures.clear();
  }

  /** Number of tracked keys (tests). */
  get size(): number {
    return this.failures.size;
  }

  /**
   * Drops expired entries; when a spray of distinct keys (e.g. made-up email addresses) still exceeds the cap,
   * evicts the oldest-inserted keys as well, so memory stays bounded whatever the input.
   */
  private prune(now: number): void {
    for (const key of [...this.failures.keys()]) this.recent(key, now);
    if (this.failures.size <= this.maxKeys) return;
    // Evict a tenth below the cap at once, so a sustained spray does not re-run this scan on every insert.
    let excess = this.failures.size - Math.floor(this.maxKeys * 0.9);
    for (const key of this.failures.keys()) {
      if (excess-- <= 0) break;
      this.failures.delete(key);
    }
  }
}

/** Wrong passwords per account (sign-in, and the "re-enter your password" checks): 10 per 15 minutes. */
export const PASSWORD_MAX_FAILURES = 10;
export const PASSWORD_WINDOW_MS = 15 * 60_000;
/** Wrong profile PINs: 5 per 15 minutes per profile (in memory), then 429. */
export const PIN_MAX_FAILURES = 5;
export const PIN_WINDOW_MS = 15 * 60_000;
/** "Email already registered" answers (409): 5 per hour per client address / per account. */
export const EMAIL_CONFLICT_MAX = 5;
export const EMAIL_CONFLICT_WINDOW_MS = 60 * 60_000;
/** Password-reset mails per account: at most 3 per hour (plus a resend cooldown, see password.ts). */
export const RESET_MAIL_MAX = 3;
export const RESET_MAIL_WINDOW_MS = 60 * 60_000;

/** The auth throttles, shared by every route plugin of one app instance. */
export interface AuthThrottles {
  /** Sign-in attempts keyed by the (normalised) email address — also unknown ones, so nothing is revealed. */
  login: FailureThrottle;
  /** "Current password" checks of signed-in sessions (password change, email change, profile PIN locks), keyed by user id. */
  accountPassword: FailureThrottle;
  /** Wrong profile PINs, keyed by profile id. */
  pin: FailureThrottle;
  /** 409 "email already registered" on sign-up, keyed by client address (IPv6: its /64). */
  registerConflict: FailureThrottle;
  /** 409 "email already registered" on email change, keyed by user id. */
  emailChangeConflict: FailureThrottle;
  /** Password-reset mails sent, keyed by user id. */
  resetMail: FailureThrottle;
  clear(): void;
}

function createAuthThrottles(): AuthThrottles {
  const all = {
    login: new FailureThrottle(PASSWORD_MAX_FAILURES, PASSWORD_WINDOW_MS, 50_000),
    accountPassword: new FailureThrottle(PASSWORD_MAX_FAILURES, PASSWORD_WINDOW_MS),
    pin: new FailureThrottle(PIN_MAX_FAILURES, PIN_WINDOW_MS),
    registerConflict: new FailureThrottle(EMAIL_CONFLICT_MAX, EMAIL_CONFLICT_WINDOW_MS, 50_000),
    emailChangeConflict: new FailureThrottle(EMAIL_CONFLICT_MAX, EMAIL_CONFLICT_WINDOW_MS),
    resetMail: new FailureThrottle(RESET_MAIL_MAX, RESET_MAIL_WINDOW_MS),
  };
  return {
    ...all,
    clear() {
      for (const throttle of Object.values(all)) throttle.clear();
    },
  };
}

// Keyed by the app's service container: it is the one object every (encapsulated) route plugin shares.
const shared = new WeakMap<object, AuthThrottles>();

export function authThrottles(app: { services: object }): AuthThrottles {
  let throttles = shared.get(app.services);
  if (!throttles) {
    throttles = createAuthThrottles();
    shared.set(app.services, throttles);
  }
  return throttles;
}

/** Throws 429 (with `retry-after`) when `wait` > 0. */
export function throwIfThrottled(reply: FastifyReply, wait: number, message: string): void {
  if (wait <= 0) return;
  reply.header('retry-after', String(wait));
  throw errors.rateLimited(message);
}

/**
 * Counts one "current password" check of a signed-in account up front (see FailureThrottle.begin) and verifies
 * it. Throws 429 once 10 wrong passwords were tried within 15 minutes; a correct password clears the counter.
 */
export async function checkAccountPassword(
  app: { services: object },
  reply: FastifyReply,
  userId: string,
  verify: () => Promise<boolean>,
): Promise<boolean> {
  const throttle = authThrottles(app).accountPassword;
  throwIfThrottled(reply, throttle.begin(userId), 'Too many incorrect passwords. Try again later.');
  const ok = await verify();
  if (ok) throttle.reset(userId);
  return ok;
}

/**
 * Key for per-address limits, grouped like @fastify/rate-limit does: IPv4 (and IPv4-mapped IPv6) per address,
 * IPv6 per /64 (one customer line usually gets a whole /64, so per-address keys would be free to rotate).
 */
export function clientAddressKey(ip: string): string {
  const raw = ip.trim().toLowerCase().split('%')[0]!;
  if (!isIPv6(raw)) return raw;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(raw);
  if (mapped) return mapped[1]!;
  const [head, tail] = raw.includes('::') ? (raw.split('::') as [string, string]) : [raw, undefined];
  const groupsOf = (part: string | undefined) =>
    (part ? part.split(':') : []).flatMap((g) => (g.includes('.') ? ['0', '0'] : [g])); // embedded IPv4 = 2 groups
  const left = groupsOf(head);
  const right = groupsOf(tail);
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g || '0', 16).toString(16))
    .join(':')}::/64`;
}
