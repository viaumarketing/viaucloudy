import { describe, expect, it } from 'vitest';
import {
  caretAfterFormat,
  codeFromParam,
  formatCountdown,
  formatUserCode,
  isCompleteUserCode,
  normalizeUserCode,
} from './activate-code';

describe('TV code formatting', () => {
  it('upper-cases and strips everything but letters and digits', () => {
    expect(normalizeUserCode('bcdf gh23')).toBe('BCDFGH23');
    expect(normalizeUserCode(' BCDF-GH23 ')).toBe('BCDFGH23');
    expect(normalizeUserCode('b.c_d/f–g h 2 3 extra')).toBe('BCDFGH23');
  });

  it('inserts the dash after four characters as the code grows', () => {
    expect(formatUserCode('')).toBe('');
    expect(formatUserCode('bcd')).toBe('BCD');
    expect(formatUserCode('bcdf')).toBe('BCDF');
    expect(formatUserCode('bcdfg')).toBe('BCDF-G');
    expect(formatUserCode('bcdfgh23')).toBe('BCDF-GH23');
  });

  it('formats pasted codes however they were written', () => {
    expect(formatUserCode('bcdf-gh23')).toBe('BCDF-GH23');
    expect(formatUserCode('BCDF GH23')).toBe('BCDF-GH23');
    expect(formatUserCode('  bcdfgh23\n')).toBe('BCDF-GH23');
    // Never longer than a code.
    expect(formatUserCode('BCDF-GH23-XYZ')).toBe('BCDF-GH23');
  });

  it('knows when all eight characters are there', () => {
    expect(isCompleteUserCode('BCDF-GH2')).toBe(false);
    expect(isCompleteUserCode('bcdf gh23')).toBe(true);
  });

  it('keeps the caret after the same characters when the dash moves', () => {
    // Typed the 5th character at the end: "BCDFG" → "BCDF-G", caret after the G.
    expect(caretAfterFormat('BCDFG', 5)).toBe(6);
    // Caret in the first group stays put.
    expect(caretAfterFormat('BCDF-GH23', 2)).toBe(2);
    // Deleting the dash leaves the caret before the second group.
    expect(caretAfterFormat('BCDFGH23', 4)).toBe(4);
    expect(caretAfterFormat('bcdf-gh', 7)).toBe(7);
  });

  it('accepts only real codes from a link', () => {
    expect(codeFromParam('bcdfgh23')).toBe('BCDF-GH23');
    expect(codeFromParam('BCDF-GH23')).toBe('BCDF-GH23');
    expect(codeFromParam('BCDF')).toBeNull();
    expect(codeFromParam('<script>alert(1)</script>')).toBeNull();
    expect(codeFromParam('x'.repeat(40))).toBeNull();
    expect(codeFromParam(null)).toBeNull();
  });

  it('formats the countdown', () => {
    expect(formatCountdown(899)).toBe('14:59');
    expect(formatCountdown(61)).toBe('1:01');
    expect(formatCountdown(-3)).toBe('0:00');
  });
});
