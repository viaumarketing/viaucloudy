import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { errors } from '../../lib/errors';

/**
 * Keyset pagination for the admin listings. Every listing orders by a few keys in ONE direction whose last
 * key is unique (the row id), so `(k1, k2) < (v1, v2)` (row-value comparison, index friendly) selects the
 * next page without skipping or repeating rows when rows are added while paging.
 *
 * Key values travel inside the opaque cursor in their Postgres text form (selected with `::text`) and are cast
 * back on the next request, so timestamps keep their microsecond precision (a JS Date would truncate to ms and
 * repeat/skip rows created within the same millisecond).
 */

export type CursorCast = 'timestamptz' | 'text' | 'uuid';

export interface CursorKey {
  expr: SQL | AnyColumn;
  cast: CursorCast;
}

export interface CursorOrder {
  /** Listing identifier: a cursor issued by another listing (or sort) is rejected with 400. */
  scope: string;
  dir: 'asc' | 'desc';
  keys: CursorKey[];
}

/** Select this to learn a row's cursor values. */
export const cursorValues = (order: CursorOrder): SQL<string[]> =>
  sql<string[]>`array[${sql.join(
    order.keys.map((k) => sql`(${k.expr})::text`),
    sql`, `,
  )}]`;

export const cursorOrderBy = (order: CursorOrder): SQL[] =>
  order.keys.map((k) => (order.dir === 'asc' ? sql`${k.expr} asc` : sql`${k.expr} desc`));

/** Rows strictly after the cursor position. */
export function afterCursor(order: CursorOrder, values: string[]): SQL {
  const left = sql.join(
    order.keys.map((k) => sql`${k.expr}`),
    sql`, `,
  );
  const right = sql.join(
    order.keys.map((k, i) => sql`cast(${values[i]!} as ${sql.raw(k.cast)})`),
    sql`, `,
  );
  return sql`(${left}) ${sql.raw(order.dir === 'asc' ? '>' : '<')} (${right})`;
}

/** Key values: sort titles can be long (up to 1000 characters ≈ 4 KB base64 for CJK text — see AdminCursor). */
const Payload = z.object({ s: z.string(), k: z.array(z.string().max(1000)).min(1).max(4) });

/** Shape checks per cast so a forged cursor yields 400 instead of a Postgres cast error (500). */
const PATTERNS: Record<CursorCast, RegExp> = {
  timestamptz: /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/,
  text: /^[^\u0000]*$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
};

export const encodeCursor = (order: CursorOrder, values: string[]): string =>
  Buffer.from(JSON.stringify({ s: order.scope, k: values }), 'utf8').toString('base64url');

export function decodeCursor(order: CursorOrder, cursor: string | undefined): string[] | null {
  if (!cursor) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw errors.badRequest('Invalid cursor');
  }
  const parsed = Payload.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.s !== order.scope ||
    parsed.data.k.length !== order.keys.length ||
    parsed.data.k.some((v, i) => !PATTERNS[order.keys[i]!.cast].test(v))
  ) {
    throw errors.badRequest('Invalid cursor');
  }
  return parsed.data.k;
}

/**
 * Splits a `limit + 1` result into the page and the next cursor. `rows` must carry their cursor values in
 * `cursor` (see `cursorValues`).
 */
export function pageOf<T extends { cursor: string[] }>(
  order: CursorOrder,
  rows: T[],
  limit: number,
): { rows: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return { rows: pageRows, nextCursor: hasMore && last ? encodeCursor(order, last.cursor) : null };
}
