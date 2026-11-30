/** Pure layout maths (unit tested); `useAppLayout()` in ./layout binds it to the window size. */

/**
 * Responsive measurements shared by every screen. Phones get a portrait UI; tablets (short side ≥ 600 dp)
 * get more cards per row, wider gutters and two-pane title details in landscape / on large screens.
 */
export interface AppLayout {
  width: number;
  height: number;
  isTablet: boolean;
  isLandscape: boolean;
  /** Two panes side by side (title details, settings). */
  twoPane: boolean;
  /** Horizontal page padding. */
  gutter: number;
  /** Gap between cards. */
  gap: number;
  /** Poster cards visible per row (fractional on phones: the next card peeks in). */
  postersPerRow: number;
  /** Landscape (16:9) cards visible per row. */
  landscapePerRow: number;
  /** Columns of poster grids (My List, search, More like this). */
  gridColumns: number;
  posterWidth: number;
  landscapeWidth: number;
  /** Max width of forms / single-column content. */
  contentMaxWidth: number;
}

export function computeLayout(width: number, height: number): AppLayout {
  const shortSide = Math.min(width, height);
  const isTablet = shortSide >= 600;
  const isLandscape = width > height;
  const gutter = width >= 1000 ? 40 : isTablet ? 32 : 16;
  const gap = isTablet ? 12 : 8;
  const inner = width - gutter;
  const postersPerRow =
    width >= 1300 ? 8.3 : width >= 1000 ? 6.3 : width >= 760 ? 5.3 : width >= 560 ? 4.3 : 3.3;
  const landscapePerRow = width >= 1300 ? 4.3 : width >= 1000 ? 3.3 : width >= 700 ? 2.4 : 1.4;
  const gridColumns = width >= 1300 ? 8 : width >= 1000 ? 6 : width >= 760 ? 5 : width >= 560 ? 4 : 3;
  return {
    width,
    height,
    isTablet,
    isLandscape,
    twoPane: width >= 900,
    gutter,
    gap,
    postersPerRow,
    landscapePerRow,
    gridColumns,
    posterWidth: Math.floor(inner / postersPerRow - gap),
    landscapeWidth: Math.floor(inner / landscapePerRow - gap),
    contentMaxWidth: 560,
  };
}

/** Width of a grid cell for `columns` columns inside `width` with page `gutter` and card `gap`. */
export const gridCellWidth = (width: number, columns: number, gutter: number, gap: number): number =>
  Math.floor((width - gutter * 2 - gap * (columns - 1)) / columns);
