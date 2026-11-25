import { and, eq, exists, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import type { DbOrTx } from '../db/client';
import { episodes, libraries, mediaFiles, titles } from '../db/schema';

/**
 * Who is looking: the selected profile's maturity cap + the plan's library allow-list.
 * Build it from `request.profile` and `request.entitlements` (see `viewerFromRequest`).
 */
export interface Viewer {
  profileId: string;
  maxMaturity: number;
  /** null = all libraries. Empty array = nothing visible. */
  libraryIds: string[] | null;
  isKids: boolean;
}

export function viewerFromRequest(request: {
  profile: { id: string; maturityLevel: number; isKids: boolean } | null;
  entitlements: { libraryIds: string[] | null } | null;
}): Viewer {
  if (!request.profile || !request.entitlements) throw new Error('viewerFromRequest requires requireProfile + requireEntitlement');
  return {
    profileId: request.profile.id,
    maxMaturity: request.profile.maturityLevel,
    libraryIds: request.entitlements.libraryIds,
    isKids: request.profile.isKids,
  };
}

/** A movie/episode is playable when it has at least one present (non-missing) media file. */
export const titleHasPlayableMedia = (): SQL =>
  or(
    exists(
      sql`(select 1 from ${mediaFiles} where ${mediaFiles.titleId} = ${titles.id} and ${mediaFiles.isMissing} = false and ${mediaFiles.episodeId} is null)`,
    ),
    exists(
      sql`(select 1 from ${mediaFiles} inner join ${episodes} on ${episodes.id} = ${mediaFiles.episodeId} where ${episodes.titleId} = ${titles.id} and ${mediaFiles.isMissing} = false)`,
    ),
  )!;

/**
 * WHERE conditions that every catalog / playback query on `titles` must apply.
 * Usage: db.select().from(titles).innerJoin(libraries, eq(libraries.id, titles.libraryId)).where(and(...titleVisibility(viewer), ...))
 * (The libraries join is required — the predicate checks libraries.is_enabled.)
 */
export function titleVisibility(viewer: Viewer): SQL[] {
  const conds: SQL[] = [
    eq(titles.isHidden, false),
    lte(titles.maturityLevel, viewer.maxMaturity),
    eq(libraries.isEnabled, true),
    titleHasPlayableMedia(),
  ];
  if (viewer.libraryIds !== null) {
    conds.push(viewer.libraryIds.length ? inArray(titles.libraryId, viewer.libraryIds) : sql`false`);
  }
  return conds;
}

/** Convenience single-title check (used by details / playback). */
export async function isTitleVisible(db: DbOrTx, titleId: string, viewer: Viewer): Promise<boolean> {
  const rows = await db
    .select({ id: titles.id })
    .from(titles)
    .innerJoin(libraries, eq(libraries.id, titles.libraryId))
    .where(and(eq(titles.id, titleId), ...titleVisibility(viewer)))
    .limit(1);
  return rows.length > 0;
}
