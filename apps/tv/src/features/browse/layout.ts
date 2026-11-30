import { card, RAIL_WIDTH } from '../../ui/metrics';

/**
 * Layout of the browse screens in design px (1920×1080): the hero (billboard or the focused title) fills the
 * top, the rows scroll in the clipped area below it, and the focused row always sits at the top of that area.
 */
export const CONTENT_LEFT = RAIL_WIDTH + 52;
export const HERO_TOP = 84;
export const HERO_WIDTH = 940;
export const HERO_BUTTONS_TOP = 466;
export const ROWS_TOP = 576;
/**
 * The rows area starts one card gap left of the content edge: a card scrolled past the left edge ends exactly
 * there and is clipped away, while the focused card (scaled, with its ring) still fits.
 */
export const ROW_INSET = card.gap;
export const ROWS_LEFT = CONTENT_LEFT - ROW_INSET;

export const ROW_TITLE_HEIGHT = 40;
/** Room above and below the cards for the focus scale and ring. */
export const ROW_PADDING_Y = 22;
export const ROW_GAP = 6;
export const RANK_WIDTH = 116;

export type RowLayoutKind = 'standard' | 'top10';

export function rowItemWidth(kind: RowLayoutKind): number {
  return kind === 'top10' ? RANK_WIDTH + card.landscapeWidth : card.landscapeWidth;
}

/** Horizontal offset that puts item `index` at the row's left edge (the remembered position). Pure. */
export function rowScrollOffset(index: number, kind: RowLayoutKind): number {
  return Math.max(0, index) * (rowItemWidth(kind) + card.gap);
}

/** Vertical offset that brings the row starting at `rowTop` to the top of the rows area. Pure. */
export function pageScrollOffset(rowTop: number): number {
  return Math.max(0, rowTop);
}

export const ROW_HEIGHT = ROW_TITLE_HEIGHT + ROW_PADDING_Y * 2 + card.landscapeHeight + ROW_GAP;
