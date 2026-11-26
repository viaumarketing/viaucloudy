import { createHash } from 'node:crypto';

/** Stable 32-bit seed from a string (deterministic artwork / clip variation). */
export const seedOf = (value: string): number => createHash('sha1').update(value).digest().readUInt32BE(0);

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);
export const hoursBefore = (now: Date, hours: number): Date => new Date(now.getTime() - hours * HOUR_MS);
export const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Run `fn` over `items` with at most `limit` running at once. After the first failure no further items are
 * started, but the ones already running are awaited before the error is rethrown, so callers can clean up
 * (temp dirs, locks) knowing nothing is still writing.
 */
export async function runLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: { error: unknown } | null = null;
  const worker = async () => {
    while (!failure && next < items.length) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (failure) throw (failure as { error: unknown }).error;
}
