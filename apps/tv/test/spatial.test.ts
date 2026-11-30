import { describe, expect, it } from 'vitest';
import { directionForKey, findNextFocus, isInBeam, majorAxisDistance, type Rect } from '../src/tv/spatial';

const rect = (left: number, top: number, width = 100, height = 60): Rect => ({ left, top, width, height });

/** A browse screen in miniature: a nav rail on the left, two rows of cards. */
const rail = [
  { id: 'nav-search', rect: rect(20, 200, 80, 60) },
  { id: 'nav-home', rect: rect(20, 280, 80, 60) },
  { id: 'nav-shows', rect: rect(20, 360, 80, 60) },
];
const row1 = [0, 1, 2, 3].map((i) => ({ id: `r1-${i}`, rect: rect(180 + i * 124, 300) }));
const row2 = [0, 1, 2, 3].map((i) => ({ id: `r2-${i}`, rect: rect(180 + i * 124, 420) }));
const all = [...rail, ...row1, ...row2];

describe('findNextFocus (D-pad focus search)', () => {
  it('moves along a row to the neighbouring card', () => {
    expect(findNextFocus(row1[1]!.rect, all, 'right')).toBe('r1-2');
    expect(findNextFocus(row1[1]!.rect, all, 'left')).toBe('r1-0');
  });

  it('moves down to the card below (in the beam), not the nearest corner', () => {
    expect(findNextFocus(row1[2]!.rect, all, 'down')).toBe('r2-2');
    expect(findNextFocus(row2[3]!.rect, all, 'up')).toBe('r1-3');
  });

  it('leaves the first card of a row for the navigation rail', () => {
    expect(findNextFocus(row1[0]!.rect, all, 'left')).toBe('nav-home');
  });

  it('prefers candidates in the beam even when one outside it is closer', () => {
    const from = rect(0, 0, 100, 100);
    const inBeamFar = { id: 'far', rect: rect(400, 10, 100, 80) };
    const offBeamNear = { id: 'near', rect: rect(120, 150, 100, 80) };
    expect(findNextFocus(from, [offBeamNear, inBeamFar], 'right')).toBe('far');
  });

  it('returns null at the edge (nothing in that direction)', () => {
    expect(findNextFocus(row1[3]!.rect, all, 'right')).toBeNull();
    expect(findNextFocus(rail[0]!.rect, rail, 'up')).toBeNull();
  });

  it('ignores invisible (zero-size) elements', () => {
    const hidden = { id: 'hidden', rect: rect(310, 300, 0, 0) };
    expect(findNextFocus(row1[0]!.rect, [hidden, ...row1], 'right')).toBe('r1-1');
  });

  it('measures beams and gaps per axis', () => {
    expect(isInBeam(rect(0, 0), rect(200, 30), 'right')).toBe(true);
    expect(isInBeam(rect(0, 0), rect(200, 70), 'right')).toBe(false);
    expect(majorAxisDistance(rect(0, 0), rect(150, 0), 'right')).toBe(50);
    expect(majorAxisDistance(rect(0, 0), rect(50, 0), 'right')).toBe(0);
  });

  it('maps arrow keys to directions', () => {
    expect(directionForKey('ArrowUp')).toBe('up');
    expect(directionForKey('ArrowRight')).toBe('right');
    expect(directionForKey('Enter')).toBeNull();
  });
});
