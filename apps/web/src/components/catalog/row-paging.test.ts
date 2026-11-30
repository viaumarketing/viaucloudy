import { describe, expect, it } from 'vitest';
import {
  canPageNext,
  canPagePrev,
  cardsPerPage,
  clampOffset,
  edgeOf,
  offsetToReveal,
  pageIndicator,
  pageNext,
  pagePrev,
  shouldLoadMore,
  uniqueById,
} from './row-paging';

describe('row paging', () => {
  it('pages by whole cards (fractional phone peeks round down, never below one)', () => {
    expect(cardsPerPage(6)).toBe(6);
    expect(cardsPerPage(2.3)).toBe(2);
    expect(cardsPerPage(0.5)).toBe(1);
  });

  it('moves a page at a time and ends on a full last page', () => {
    // 20 cards, 6 per page: 0 → 6 → 12 → 14 (the last page shows cards 14–19, not 18–19 alone).
    expect(pageNext(0, 6, 20)).toBe(6);
    expect(pageNext(6, 6, 20)).toBe(12);
    expect(pageNext(12, 6, 20)).toBe(14);
    expect(pageNext(14, 6, 20)).toBe(14);
    expect(pagePrev(14, 6)).toBe(8);
    expect(pagePrev(4, 6)).toBe(0);
  });

  it('offers "next" while cards are left or the row endpoint has more', () => {
    expect(canPagePrev(0)).toBe(false);
    expect(canPagePrev(6)).toBe(true);
    expect(canPageNext(14, 6, 20, false)).toBe(false);
    expect(canPageNext(14, 6, 20, true)).toBe(true);
    expect(canPageNext(0, 6, 4, false)).toBe(false);
  });

  it('fetches the next page while a page of loaded cards is still ahead', () => {
    expect(shouldLoadMore(0, 6, 20, true, false)).toBe(false);
    expect(shouldLoadMore(6, 6, 20, true, false)).toBe(false);
    expect(shouldLoadMore(8, 6, 20, true, false)).toBe(true);
    // Not while a request is running, nor at the end of the row.
    expect(shouldLoadMore(8, 6, 20, true, true)).toBe(false);
    expect(shouldLoadMore(14, 6, 20, false, false)).toBe(false);
    // A short first page loads more at once.
    expect(shouldLoadMore(0, 6, 8, true, false)).toBe(true);
  });

  it('keeps the offset valid when the viewport (cards per page) or the row shrinks', () => {
    expect(clampOffset(14, 7, 20)).toBe(13);
    expect(clampOffset(12, 6, 10)).toBe(4);
    expect(clampOffset(3, 6, 4)).toBe(0);
    expect(clampOffset(-2, 6, 20)).toBe(0);
  });

  it('reveals a keyboard-focused card by paging just enough', () => {
    // Visible 6–11: card 12 becomes the first of the next page, card 5 the last of the previous one.
    expect(offsetToReveal(12, 6, 6, 30)).toBe(12);
    expect(offsetToReveal(5, 6, 6, 30)).toBe(0);
    expect(offsetToReveal(9, 6, 6, 30)).toBe(6);
    expect(offsetToReveal(29, 6, 6, 30)).toBe(24);
  });

  it('reports the page dots, counting the clamped last page as the last one', () => {
    expect(pageIndicator(0, 6, 20)).toEqual({ current: 0, count: 4 });
    expect(pageIndicator(6, 6, 20)).toEqual({ current: 1, count: 4 });
    expect(pageIndicator(14, 6, 20)).toEqual({ current: 3, count: 4 });
    expect(pageIndicator(0, 6, 3)).toEqual({ current: 0, count: 1 });
  });

  it('grows previews inwards at the edges of the visible page', () => {
    expect(edgeOf(6, 6, 6)).toBe('start');
    expect(edgeOf(11, 6, 6)).toBe('end');
    expect(edgeOf(8, 6, 6)).toBe('center');
    expect(edgeOf(0, 0, 1)).toBe('center');
  });

  it('drops duplicate cards from later pages', () => {
    expect(uniqueById([{ id: 'a' }, { id: 'b' }, { id: 'a' }]).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
