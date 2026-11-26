import { getTableName, sql, type Column, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { UserRole } from '@viaucloudy/contracts';
import { errors } from '../../lib/errors';

/** OpenAPI metadata shared by every admin route. */
export const ADMIN_TAGS = ['admin'];
export const SECURED = [{ bearerAuth: [] }];

export interface AdminActor {
  userId: string;
  role: UserRole;
  ip: string;
}

/** The signed-in staff member performing the request (routes run `authenticate` + `requireAdmin` first). */
export function actorOf(request: FastifyRequest): AdminActor {
  if (!request.auth) throw errors.unauthorized();
  return { userId: request.auth.userId, role: request.auth.role, ip: request.ip };
}

/**
 * Fully qualified `"table"."column"` reference. Drizzle renders columns unqualified in single-table selects,
 * which inside a correlated subquery would bind to the subquery's own table — outer references must use this.
 */
export const qualified = (column: Column): SQL => sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`;

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Escapes LIKE/ILIKE wildcards so user input matches literally (Postgres' default escape character is `\`). */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `%value%` for a case-insensitive substring search. */
export const containsPattern = (value: string): string => `%${escapeLike(value)}%`;

/** Trimmed string or null (empty strings clear nullable text columns). */
export const nullableText = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const t = value.trim();
  return t.length ? t : null;
};

/** "S1:E3 · Name" — the label every client shows for an episode. */
export function episodeLabel(seasonNumber: number | null, episodeNumber: number | null, name: string | null): string | null {
  if (seasonNumber === null || episodeNumber === null) return null;
  const code = `S${seasonNumber}:E${episodeNumber}`;
  return name ? `${code} · ${name}` : code;
}

/** True for a Postgres foreign-key violation (drizzle may wrap the driver error in `cause`). */
export function isForeignKeyViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 3; depth++) {
    if ((e as { code?: unknown }).code === '23503') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Audit `meta` is stored as a JSON string; expose it as an object (non-object JSON is wrapped). */
export function parseAuditMeta(raw: string | null): Record<string, unknown> | null {
  if (raw === null || raw === '') return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    return { value };
  } catch {
    return { raw };
  }
}
