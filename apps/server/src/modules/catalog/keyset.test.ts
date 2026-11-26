import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { titles } from '../../db/schema';
import { createTestContext, type TestContext } from '../../../test/helpers';
import { decodeKeysetCursor, decodeOffsetCursor, encodeKeysetCursor, encodeOffsetCursor, type KeyCast, type OrderKey } from './keyset';

const key = (cast: KeyCast): OrderKey[] => [{ expr: titles.id, dir: 'asc', cast }];
const forge = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url');

/** Values Postgres itself prints for each type (what real cursors carry). */
const VALID: Record<KeyCast, string[]> = {
  timestamptz: ['2024-01-01 00:00:00+00', '2024-02-29 23:59:59.123456+05:30', '1999-12-31 08:15:00.5-03:30', '2030-06-01T10:00:00Z'],
  float8: ['0', '-0', '12.5', '1e+100', '1.7976931348623157e+308', '5e-324', '-1.5e-10', 'NaN', 'Infinity', '-Infinity'],
  int4: ['0', '-7', '2147483647', '-2147483648'],
  text: ['', 'zebra', "o'neil", 'amélie & co %_\\'],
  uuid: ['00000000-0000-4000-8000-000000000000', 'A0392248-65B2-4611-A871-4A7E915CBCAC'],
  date: ['2024-02-29', '0001-01-01', '9999-12-31'],
};

/** Well-shaped but invalid: each used to reach Postgres and fail the cast (500). */
const INVALID: Record<KeyCast, string[]> = {
  timestamptz: ['2024-13-01 00:00:00+00', '2023-02-29 00:00:00+00', '0000-01-01 00:00:00+00', '2024-01-01 24:30:00+00', '2024-01-01 10:60:00+00', '2024-01-01 10:00:00+16', 'yesterday', '2024-01-01'],
  float8: ['1e999', '-1e999', '1e-999', 'abc', '1.2.3', '', '0x10', '1e'],
  int4: ['2147483648', '-2147483649', '1.5', '', '99999999999'],
  text: ['a\u0000b'],
  uuid: ['not-a-uuid', '00000000-0000-4000-8000-00000000000'],
  date: ['2024-02-30', '2023-02-29', '2024-00-10', '0000-01-01', '2024-1-1'],
};

describe('catalog keyset cursors', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());

  it('round-trips cursors bound to their listing', () => {
    const keys: OrderKey[] = [...key('float8'), ...key('uuid')];
    const cursor = encodeKeysetCursor('genre:drama', ['12.5', '00000000-0000-4000-8000-000000000000']);
    expect(decodeKeysetCursor(cursor, 'genre:drama', keys)).toEqual(['12.5', '00000000-0000-4000-8000-000000000000']);
    expect(decodeKeysetCursor(undefined, 'genre:drama', keys)).toBeNull();
    expect(() => decodeKeysetCursor(cursor, 'genre:comedy', keys)).toThrow(/Invalid cursor/);
    expect(() => decodeKeysetCursor(cursor, 'genre:drama', key('float8'))).toThrow(/Invalid cursor/); // wrong arity
    expect(() => decodeKeysetCursor('%%%', 'genre:drama', keys)).toThrow(/Invalid cursor/);
    expect(() => decodeKeysetCursor(forge({ s: 'genre:drama', k: 'nope' }), 'genre:drama', keys)).toThrow(/Invalid cursor/);

    expect(decodeOffsetCursor(encodeOffsetCursor('top10', 10), 'top10')).toBe(10);
    expect(decodeOffsetCursor(undefined, 'top10')).toBe(0);
    expect(() => decodeOffsetCursor(encodeOffsetCursor('top10', 10), 'continue')).toThrow(/Invalid cursor/);
    expect(() => decodeOffsetCursor(forge({ s: 'top10', o: -1 }), 'top10')).toThrow(/Invalid cursor/);
  });

  it('accepts every value Postgres prints, and each accepted value casts in Postgres', async () => {
    for (const [cast, values] of Object.entries(VALID) as Array<[KeyCast, string[]]>) {
      for (const value of values) {
        expect(decodeKeysetCursor(forge({ s: 'x', k: [value] }), 'x', key(cast)), `${cast} ${value}`).toEqual([value]);
        await t.db.execute(sql`select cast(${value} as ${sql.raw(cast)})`);
      }
    }
  });

  it('rejects well-shaped values that Postgres would refuse to cast (400, not 500)', async () => {
    for (const [cast, values] of Object.entries(INVALID) as Array<[KeyCast, string[]]>) {
      for (const value of values) {
        expect(() => decodeKeysetCursor(forge({ s: 'x', k: [value] }), 'x', key(cast)), `${cast} ${JSON.stringify(value)}`).toThrow(/Invalid cursor/);
      }
    }
    // Sanity: these really are cast errors in Postgres (so the checks above are what keeps them from a 500).
    for (const [cast, value] of [['float8', '1e999'], ['date', '2024-02-30'], ['timestamptz', '2024-13-01 00:00:00+00'], ['int4', '2147483648']] as const) {
      await expect(t.db.execute(sql`select cast(${value} as ${sql.raw(cast)})`)).rejects.toThrow();
    }
  });
});
