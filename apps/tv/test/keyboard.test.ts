import { describe, expect, it } from 'vitest';
import {
  acceptsTypedCharacter,
  applyKey,
  INITIAL_KEYBOARD_STATE,
  KEYBOARD_COLUMNS,
  keyboardRows,
  type KeyboardMode,
  type KeyDef,
} from '../src/features/keyboard/model';

const MODES: KeyboardMode[] = ['search', 'email', 'password', 'url'];
const find = (rows: KeyDef[][], id: string) => rows.flat().find((key) => key.id === id)!;

describe('on-screen keyboard layouts', () => {
  it('fills every row of every layout exactly (a rectangular grid the D-pad can walk)', () => {
    for (const mode of MODES) {
      for (const layer of ['letters', 'symbols'] as const) {
        const rows = keyboardRows(mode, { layer, shift: false });
        for (const row of rows) expect(row.reduce((sum, key) => sum + (key.span ?? 1), 0)).toBe(KEYBOARD_COLUMNS);
        const ids = rows.flat().map((key) => key.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });

  it('fills every row of the second password symbols page too', () => {
    const rows = keyboardRows('password', { layer: 'symbols', shift: true });
    for (const row of rows) expect(row.reduce((sum, key) => sum + (key.span ?? 1), 0)).toBe(KEYBOARD_COLUMNS);
    expect(rows.length).toBe(keyboardRows('password', INITIAL_KEYBOARD_STATE).length);
    const ids = rows.flat().map((key) => key.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('can type every printable ASCII character into a password (letters, both symbol pages, Space)', () => {
    const typed = new Set<string>();
    for (const state of [
      { layer: 'letters', shift: false },
      { layer: 'letters', shift: true },
      { layer: 'symbols', shift: false },
      { layer: 'symbols', shift: true },
    ] as const) {
      for (const key of keyboardRows('password', state).flat()) {
        if (key.action === 'insert' && key.text) typed.add(key.text);
        if (key.action === 'space') typed.add(' ');
      }
    }
    const missing = [];
    for (let code = 32; code < 127; code += 1) if (!typed.has(String.fromCharCode(code))) missing.push(String.fromCharCode(code));
    expect(missing).toEqual([]);
  });

  it('names symbol keys for screen readers', () => {
    const page2 = keyboardRows('password', { layer: 'symbols', shift: true }).flat();
    expect(page2.find((key) => key.text === '(')?.name).toBe('left parenthesis');
    expect(page2.find((key) => key.action === 'shift')?.name).toMatch(/page 1/);
  });

  it('keeps the same size when switching to numbers and symbols', () => {
    for (const mode of MODES) {
      expect(keyboardRows(mode, { layer: 'symbols', shift: false }).length).toBe(
        keyboardRows(mode, { layer: 'letters', shift: false }).length,
      );
    }
  });

  it('offers what each field needs: @ for email, : and https:// for server addresses, Space for search', () => {
    const email = keyboardRows('email', INITIAL_KEYBOARD_STATE).flat();
    expect(email.some((key) => key.text === '@')).toBe(true);
    expect(email.some((key) => key.text === '.com')).toBe(true);
    const url = keyboardRows('url', INITIAL_KEYBOARD_STATE).flat();
    expect(url.some((key) => key.text === 'https://')).toBe(true);
    expect(url.some((key) => key.text === ':')).toBe(true);
    const search = keyboardRows('search', INITIAL_KEYBOARD_STATE).flat();
    expect(search.some((key) => key.action === 'space')).toBe(true);
    expect(search.some((key) => key.action === 'submit')).toBe(false);
  });

  it('types upper case only in password fields (Shift)', () => {
    const lower = keyboardRows('password', INITIAL_KEYBOARD_STATE);
    const shifted = keyboardRows('password', { layer: 'letters', shift: true });
    expect(lower[0]![0]!.text).toBe('a');
    expect(shifted[0]![0]!.text).toBe('A');
    expect(keyboardRows('email', { layer: 'letters', shift: true })[0]![0]!.text).toBe('a');
  });
});

describe('applyKey', () => {
  const rows = keyboardRows('email', INITIAL_KEYBOARD_STATE);

  it('inserts, deletes, clears and respects the maximum length', () => {
    let state = INITIAL_KEYBOARD_STATE;
    let value = '';
    for (const id of ['k:h', 'k:i', 'k:@']) ({ value, state } = applyKey(value, find(rows, id), state));
    expect(value).toBe('hi@');
    ({ value } = applyKey(value, find(rows, 'k:gmail.com'), state));
    expect(value).toBe('hi@gmail.com');
    ({ value } = applyKey(value, find(rows, 'delete'), state));
    expect(value).toBe('hi@gmail.co');
    ({ value } = applyKey(value, find(rows, 'clear'), state));
    expect(value).toBe('');
    expect(applyKey('abc', find(rows, 'k:d'), state, 3).value).toBe('abc');
  });

  it('switches layers and shift without touching the text, and reports submit', () => {
    const layer = applyKey('x', find(rows, 'layer'), INITIAL_KEYBOARD_STATE);
    expect(layer).toEqual({ value: 'x', state: { layer: 'symbols', shift: false } });
    const passwordRows = keyboardRows('password', INITIAL_KEYBOARD_STATE);
    expect(applyKey('x', find(passwordRows, 'shift'), INITIAL_KEYBOARD_STATE).state.shift).toBe(true);
    // A layer opens on its first page in lower case (Shift does not carry over to the symbols page 2).
    expect(applyKey('x', find(passwordRows, 'layer'), { layer: 'letters', shift: true }).state).toEqual({ layer: 'symbols', shift: false });
    expect(applyKey('x', find(rows, 'submit'), INITIAL_KEYBOARD_STATE).submit).toBe(true);
  });
});

describe('hardware keyboard typing (browser preview)', () => {
  it('accepts the characters each field allows', () => {
    expect(acceptsTypedCharacter('email', '@')).toBe(true);
    expect(acceptsTypedCharacter('email', ' ')).toBe(false);
    expect(acceptsTypedCharacter('url', ':')).toBe(true);
    expect(acceptsTypedCharacter('search', 'é')).toBe(true);
    expect(acceptsTypedCharacter('password', ' ')).toBe(true);
    expect(acceptsTypedCharacter('password', 'Enter')).toBe(false);
  });
});
