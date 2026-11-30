/**
 * Pure paging maths of a catalog row (desktop slider). A row shows `perPage` whole cards; `offset` is the index
 * of the first visible card. Arrows move a page at a time, the last page is always full (it ends on the last
 * card), and the next page of the row endpoint is requested while one page of cards is still left to show.
 */

/** Whole cards per page: `rowItemsForWidth` may return a fractional peek (2.3 on phones), never below 1. */
export const cardsPerPage = (itemsPerRow: number): number => Math.max(1, Math.floor(itemsPerRow));

/** Highest offset that still fills a page. */
export const maxOffset = (perPage: number, total: number): number => Math.max(0, total - perPage);

/** Keeps an offset valid after a resize (fewer/more cards per page) or after cards were removed. */
export const clampOffset = (offset: number, perPage: number, total: number): number =>
  Math.min(Math.max(0, Math.floor(offset)), maxOffset(perPage, total));

export const canPagePrev = (offset: number): boolean => offset > 0;

/** More cards to the right: loaded ones, or another page the row endpoint can still deliver. */
export const canPageNext = (offset: number, perPage: number, total: number, hasMore: boolean): boolean =>
  offset + perPage < total || hasMore;

/** One page right, never past the last full page. */
export const pageNext = (offset: number, perPage: number, total: number): number =>
  clampOffset(offset + perPage, perPage, total);

/** One page left, never before the first card. */
export const pagePrev = (offset: number, perPage: number): number => Math.max(0, offset - perPage);

/**
 * Request the row's next page once fewer than two pages of loaded cards remain at or after `offset` (so the
 * page after the next one is ready before the user gets there).
 */
export const shouldLoadMore = (
  offset: number,
  perPage: number,
  loaded: number,
  hasMore: boolean,
  isFetching: boolean,
): boolean => hasMore && !isFetching && offset + perPage * 2 >= loaded;

/**
 * Offset that brings card `index` into view (keyboard navigation): moving past the right edge makes it the first
 * card of the new page, moving past the left edge makes it the last; a visible card keeps the offset.
 */
export function offsetToReveal(index: number, offset: number, perPage: number, total: number): number {
  if (index < offset) return clampOffset(index - perPage + 1, perPage, total);
  if (index >= offset + perPage) return clampOffset(index, perPage, total);
  return clampOffset(offset, perPage, total);
}

/** Page dots: which page the offset is on (the clamped last page counts as the last one) and how many. */
export function pageIndicator(
  offset: number,
  perPage: number,
  total: number,
): { current: number; count: number } {
  const count = Math.max(1, Math.ceil(total / perPage));
  if (offset >= maxOffset(perPage, total) && total > perPage) return { current: count - 1, count };
  return { current: Math.min(count - 1, Math.ceil(offset / perPage)), count };
}

/**
 * Where a visible card sits on its page, so its hover preview grows inwards instead of off the screen: the
 * first card grows to the right, the last one to the left, the others from the centre.
 */
export function edgeOf(index: number, offset: number, perPage: number): 'start' | 'end' | 'center' {
  if (perPage <= 1) return 'center';
  if (index <= offset) return 'start';
  if (index >= offset + perPage - 1) return 'end';
  return 'center';
}

/** Removes duplicate ids (a card can move between pages when the listing changes while paging). */
export function uniqueById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
