import { and, eq, type SQL } from 'drizzle-orm';
import { libraries, titles } from '../../db/schema';
import { titleVisibility } from '../../services/visibility';
import type { CatalogContext } from './context';
import { keyArray, keysetAfter, orderByKeys, type OrderKey } from './keyset';

/**
 * A visibility-filtered, keyset-paginated listing of title ids. Every catalog list (rows, browse, My List,
 * similar, people) is expressed as extra WHERE conditions + order keys on top of `titles ⋈ libraries`, so the
 * maturity / plan-library / hidden / playable-media rules can never be forgotten by a single endpoint.
 */
export interface ListingSpec {
  where: Array<SQL | undefined>;
  /** Total order; the last key must be unique (normally the title id). */
  keys: OrderKey[];
  /** Include "coming soon" titles (scheduled releases): My List and the Coming Soon row only. */
  includeUpcoming?: boolean;
}

export interface ListingPage {
  ids: string[];
  /** Sort-key values (as text) per returned id, aligned with `ids`. */
  keys: string[][];
  hasMore: boolean;
}

export const POPULARITY_KEYS: OrderKey[] = [
  { expr: titles.popularity, dir: 'desc', cast: 'float8' },
  { expr: titles.id, dir: 'desc', cast: 'uuid' },
];

export const ADDED_KEYS: OrderKey[] = [
  { expr: titles.addedAt, dir: 'desc', cast: 'timestamptz' },
  { expr: titles.id, dir: 'desc', cast: 'uuid' },
];

export async function listTitleIds(
  ctx: CatalogContext,
  spec: ListingSpec,
  opts: { limit: number; after?: string[] | null },
): Promise<ListingPage> {
  const rows = await ctx.db
    .select({ id: titles.id, k: keyArray(spec.keys) })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(...titleVisibility(ctx.viewer, { includeUpcoming: spec.includeUpcoming }), ...spec.where, opts.after ? keysetAfter(spec.keys, opts.after) : undefined))
    .orderBy(...orderByKeys(spec.keys))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  return { ids: page.map((r) => r.id), keys: page.map((r) => r.k), hasMore: rows.length > opts.limit };
}
