/**
 * Title matching: score provider search results against what the scanner parsed from the file name
 * (title + optional year) and accept only confident matches.
 *
 * score = 100 × best title similarity (title / original title / aliases)
 *       + year bonus (+20 exact, +10 off by one, −30 further off, 0 when either year is unknown)
 *       + popularity tie-break (0 … 5, log scale)
 * Accepted when similarity ≥ MIN_SIMILARITY and score ≥ MIN_SCORE.
 */

export interface ScoringCandidate {
  title: string;
  originalTitle?: string | null;
  aliases?: string[];
  year: number | null;
  popularity?: number;
}

export interface MatchTarget {
  title: string;
  year: number | null;
}

export interface ScoredResult<T> {
  candidate: T;
  score: number;
  similarity: number;
}

export const MIN_SIMILARITY = 0.7;
export const MIN_SCORE = 75;

/** Lower-case, strip diacritics/punctuation and a leading article; "&" → "and". Keeps non-Latin letters. */
export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) (?=\S)/, '')
    .replace(/\s+/g, ' ');
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const compact = s.replace(/ /g, '');
  for (let i = 0; i < compact.length - 1; i++) {
    const bg = compact.slice(i, i + 2);
    out.set(bg, (out.get(bg) ?? 0) + 1);
  }
  return out;
}

/** Sørensen–Dice coefficient over character bigrams of the normalized titles (0 … 1). */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.replace(/ /g, '') === nb.replace(/ /g, '')) return 0.98; // "Spider Man" vs "Spiderman"
  const ba = bigrams(na);
  const bb = bigrams(nb);
  if (ba.size === 0 || bb.size === 0) return 0;
  let overlap = 0;
  let total = 0;
  for (const [bg, n] of ba) {
    overlap += Math.min(n, bb.get(bg) ?? 0);
    total += n;
  }
  for (const n of bb.values()) total += n;
  return (2 * overlap) / total;
}

export function yearBonus(target: number | null, candidate: number | null): number {
  if (!target || !candidate) return 0;
  const diff = Math.abs(target - candidate);
  if (diff === 0) return 20;
  if (diff === 1) return 10;
  return -30;
}

export const popularityBonus = (popularity: number | undefined): number =>
  Math.min(5, Math.log10(1 + Math.max(0, popularity ?? 0)) * 1.5);

export function scoreCandidate<T extends ScoringCandidate>(target: MatchTarget, candidate: T): ScoredResult<T> {
  const names = [candidate.title, candidate.originalTitle, ...(candidate.aliases ?? [])].filter((n): n is string => !!n);
  const similarity = Math.max(0, ...names.map((n) => titleSimilarity(target.title, n)));
  const score = similarity * 100 + yearBonus(target.year, candidate.year) + popularityBonus(candidate.popularity);
  return { candidate, score: Math.round(score * 100) / 100, similarity };
}

/** All candidates, best first. */
export function rankCandidates<T extends ScoringCandidate>(target: MatchTarget, candidates: T[]): ScoredResult<T>[] {
  return candidates.map((c) => scoreCandidate(target, c)).sort((a, b) => b.score - a.score);
}

export const isConfident = (r: ScoredResult<unknown>): boolean => r.similarity >= MIN_SIMILARITY && r.score >= MIN_SCORE;

/** Best candidate above the acceptance threshold, or null. */
export function pickBestMatch<T extends ScoringCandidate>(target: MatchTarget, candidates: T[]): ScoredResult<T> | null {
  const best = rankCandidates(target, candidates)[0];
  return best && isConfident(best) ? best : null;
}
