/**
 * Player links, following the URL contract shared by every client:
 * `/watch/{titleId}?episode={episodeId}&t={seconds}` (all optional; without an episode the player resumes the
 * profile's "next up" episode). Pure, unit tested.
 */
export interface WatchTarget {
  titleId: string;
  episodeId?: string | null;
  /** Start position (ms); omitted → the server resumes from the profile's progress. */
  positionMs?: number | null;
  /** Start from the beginning instead of resuming. */
  fromBeginning?: boolean;
}

export function watchHref(target: WatchTarget): string {
  const params: string[] = [];
  if (target.episodeId) params.push(`episode=${encodeURIComponent(target.episodeId)}`);
  if (target.fromBeginning) params.push('t=0');
  else if (target.positionMs != null && target.positionMs > 0) params.push(`t=${Math.floor(target.positionMs / 1000)}`);
  return `/watch/${encodeURIComponent(target.titleId)}${params.length ? `?${params.join('&')}` : ''}`;
}

export interface ParsedWatchParams {
  titleId: string;
  episodeId: string | null;
  /** undefined → resume from progress; 0 → from the beginning. */
  startPositionMs: number | undefined;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseWatchParams(params: Record<string, string | string[] | undefined>): ParsedWatchParams | null {
  const titleId = first(params.titleId);
  if (!titleId) return null;
  const episode = first(params.episode);
  const t = first(params.t);
  const seconds = t != null && /^\d+$/.test(t) ? Number(t) : undefined;
  return {
    titleId,
    episodeId: episode && episode.length > 0 ? episode : null,
    startPositionMs: seconds === undefined ? undefined : seconds * 1000,
  };
}
