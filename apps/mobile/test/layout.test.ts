import { describe, expect, it } from 'vitest';
import { computeLayout, gridCellWidth } from '../src/lib/layoutMath';

describe('computeLayout', () => {
  it('phones: portrait UI, peeking rows, three grid columns', () => {
    const phone = computeLayout(390, 844);
    expect(phone.isTablet).toBe(false);
    expect(phone.twoPane).toBe(false);
    expect(phone.gutter).toBe(16);
    expect(phone.gridColumns).toBe(3);
    expect(phone.postersPerRow % 1).not.toBe(0); // the next card peeks in
  });

  it('tablets: more cards per row; two panes in landscape', () => {
    const portrait = computeLayout(1024, 1366);
    const landscape = computeLayout(1366, 1024);
    expect(portrait.isTablet).toBe(true);
    expect(portrait.gridColumns).toBeGreaterThan(computeLayout(390, 844).gridColumns);
    expect(portrait.postersPerRow).toBeGreaterThan(5);
    expect(landscape.twoPane).toBe(true);
    expect(landscape.isLandscape).toBe(true);
  });

  it('a phone in landscape is not a tablet', () => {
    const layout = computeLayout(844, 390);
    expect(layout.isTablet).toBe(false);
    expect(layout.isLandscape).toBe(true);
  });

  it('grid cells fill the width exactly (within rounding)', () => {
    const cell = gridCellWidth(390, 3, 16, 8);
    expect(cell * 3 + 8 * 2 + 16 * 2).toBeLessThanOrEqual(390);
    expect(cell * 3 + 8 * 2 + 16 * 2).toBeGreaterThan(386);
  });
});
