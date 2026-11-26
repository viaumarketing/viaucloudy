import { and, asc, desc, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { errors } from '../../lib/errors';

/**
 * Keyset ("seek") pagination helpers. A listing is ordered by a list of keys whose last entry is unique
 * (normally the title id), so the order is total and pages never skip or repeat items when rows are added.
 *
 * Sort-key values travel inside an opaque cursor as their Postgres text representation (selected with
 * `::text`) and are cast back on the next request — this keeps full timestamp (µs) and float precision, which a
 * JS round trip through Date/number would lose. Key expressions must never be NULL (wrap them in coalesce).
 */

export type KeyCast = 'timestamptz' | 'float8' | 'int4' | 'text' | 'uuid' | 'date';

export interface OrderKey {
  expr: SQL | AnyColumn;
  dir: 'asc' | 'desc';
  cast: KeyCast;
}

/** `array[(k1)::text, (k2)::text, ...]` — select it to learn the cursor values of a row. */
export const keyArray = (keys: OrderKey[]): SQL<string[]> =>
  sql<string[]>`array[${sql.join(
    keys.map((k) => sql`(${k.expr})::text`),
    sql`, `,
  )}]`;

export const orderByKeys = (keys: OrderKey[]): SQL[] => keys.map((k) => (k.dir === 'asc' ? asc(k.expr) : desc(k.expr)));

const castValue = (value: string, cast: KeyCast): SQL => sql`cast(${value} as ${sql.raw(cast)})`;

/**
 * Rows strictly after `values` in the order defined by `keys` (mixed directions supported):
 *   (k1 > v1) OR (k1 = v1 AND k2 > v2) OR ...   (">" becomes "<" for descending keys)
 */
export function keysetAfter(keys: OrderKey[], values: string[]): SQL {
  const clauses = keys.map((key, i) => {
    const equal = keys.slice(0, i).map((prev, j) => sql`${prev.expr} = ${castValue(values[j]!, prev.cast)}`);
    const beyond = sql`${key.expr} ${sql.raw(key.dir === 'asc' ? '>' : '<')} ${castValue(values[i]!, key.cast)}`;
    return and(...equal, beyond)!;
  });
  return sql`(${or(...clauses)})`;
}

// ---- opaque cursors ---------------------------------------------------------------------------------------

const KeysetCursor = z.object({ s: z.string(), k: z.array(z.string().max(500)).min(1).max(8) });

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMPTZ_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-](\d{2})(?::?(\d{2}))?)?$/;
const FLOAT_RE = /^-?(\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?$/i;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** A real calendar day in the years Postgres prints with four digits (0001–9999). */
function isCalendarDay(y: string, m: string, d: string): boolean {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= (month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1]!);
}

/**
 * Value checks per cast, strict enough that every accepted value also casts in Postgres — a forged or corrupted
 * cursor is a 400, never a cast error (500). Legitimate values are produced by Postgres' own `::text` output.
 */
const VALUE_CHECKS: Record<KeyCast, (v: string) => boolean> = {
  timestamptz: (v) => {
    const m = TIMESTAMPTZ_RE.exec(v);
    if (!m || !isCalendarDay(m[1]!, m[2]!, m[3]!)) return false;
    const [hh, mi, ss, oh, om] = [m[4], m[5], m[6], m[7], m[8]].map((x) => (x === undefined ? 0 : Number(x)));
    return hh! <= 23 && mi! <= 59 && ss! <= 59 && oh! <= 15 && om! <= 59;
  },
  float8: (v) => {
    if (/^-?Infinity$|^NaN$/i.test(v)) return true;
    if (!FLOAT_RE.test(v)) return false;
    const n = Number(v);
    // Overflow ("1e999") and underflow to zero ("1e-999") are range errors in Postgres.
    return Number.isFinite(n) && (n !== 0 || !/[1-9]/.test(v.replace(/e.*$/i, '')));
  },
  int4: (v) => /^-?\d{1,10}$/.test(v) && Number(v) >= -2_147_483_648 && Number(v) <= 2_147_483_647,
  text: (v) => !v.includes('\u0000'), // Postgres text cannot hold NUL
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  date: (v) => {
    const m = DATE_RE.exec(v);
    return !!m && isCalendarDay(m[1]!, m[2]!, m[3]!);
  },
};
const OffsetCursor = z.object({ s: z.string(), o: z.number().int().min(0).max(100_000) });

const encode = (payload: unknown): string => Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');

function decode(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw errors.badRequest('Invalid cursor');
  }
}

/**
 * `scope` binds a cursor to the listing that issued it (row id, browse sort ...): a cursor from another
 * listing has different keys and is rejected with 400 instead of silently returning a wrong page.
 */
export const encodeKeysetCursor = (scope: string, keys: string[]): string => encode({ s: scope, k: keys });

export function decodeKeysetCursor(cursor: string | undefined, scope: string, keys: OrderKey[]): string[] | null {
  if (!cursor) return null;
  const parsed = KeysetCursor.safeParse(decode(cursor));
  if (
    !parsed.success ||
    parsed.data.s !== scope ||
    parsed.data.k.length !== keys.length ||
    parsed.data.k.some((v, i) => !VALUE_CHECKS[keys[i]!.cast](v))
  ) {
    throw errors.badRequest('Invalid cursor');
  }
  return parsed.data.k;
}

export const encodeOffsetCursor = (scope: string, offset: number): string => encode({ s: scope, o: offset });

export function decodeOffsetCursor(cursor: string | undefined, scope: string): number {
  if (!cursor) return 0;
  const parsed = OffsetCursor.safeParse(decode(cursor));
  if (!parsed.success || parsed.data.s !== scope) throw errors.badRequest('Invalid cursor');
  return parsed.data.o;
}
