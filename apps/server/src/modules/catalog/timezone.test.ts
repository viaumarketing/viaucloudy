import { afterEach, describe, expect, it } from 'vitest';
import { serverTimeZone } from '../../services/jobs';
import { isoDay } from './context';

describe('server time zone (TZ)', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('"today" is the calendar day in the configured time zone, not UTC', () => {
    // 9:30 pm in Toronto on 1 December is already 2 December in UTC.
    const evening = new Date('2026-12-02T02:30:00Z');
    process.env.TZ = 'America/Toronto';
    expect(isoDay(evening)).toBe('2026-12-01');
    expect(serverTimeZone()).toBe('America/Toronto');
    process.env.TZ = 'UTC';
    expect(isoDay(evening)).toBe('2026-12-02');
  });
});
