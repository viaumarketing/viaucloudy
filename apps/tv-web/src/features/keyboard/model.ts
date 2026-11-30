/**
 * On-screen keyboard for the remote: layouts (alphabetical grid, as TV keyboards are — no hunting for letters
 * on a QWERTY layout with arrow keys) and what each key does to the text. Pure, unit tested.
 */

export type KeyboardMode = 'search' | 'email' | 'password' | 'url';
export type KeyboardLayer = 'letters' | 'symbols';

export type KeyAction = 'insert' | 'delete' | 'clear' | 'space' | 'shift' | 'layer' | 'submit';

export interface KeyDef {
  id: string;
  label: string;
  action: KeyAction;
  /** Text inserted by `insert` keys. */
  text?: string;
  /** Grid columns the key spans (default 1). */
  span?: number;
  /** Accessible name when the label is a symbol. */
  name?: string;
}

export interface KeyboardState {
  layer: KeyboardLayer;
  shift: boolean;
}

export const INITIAL_KEYBOARD_STATE: KeyboardState = { layer: 'letters', shift: false };

/** Columns of the key grid (every row sums to this). */
export const KEYBOARD_COLUMNS = 7;

const insert = (text: string, label = text, name?: string): KeyDef => ({
  id: `k:${text}`,
  label,
  action: 'insert',
  text,
  ...(name ? { name } : {}),
});

function letterRows(shift: boolean, mode: KeyboardMode): KeyDef[][] {
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('').map((c) => insert(shift ? c.toUpperCase() : c));
  const tail: KeyDef[] =
    mode === 'email'
      ? [insert('@', '@', 'at sign'), insert('.', '.', 'dot')]
      : mode === 'url'
        ? [insert('.', '.', 'dot'), insert(':', ':', 'colon')]
        : mode === 'password'
          ? [insert('.', '.', 'dot'), insert('-', '-', 'dash')]
          : [insert('-', '-', 'dash'), insert("'", "'", 'apostrophe')];
  const all = [...letters, ...tail];
  const rows: KeyDef[][] = [];
  for (let i = 0; i < all.length; i += KEYBOARD_COLUMNS) rows.push(all.slice(i, i + KEYBOARD_COLUMNS));
  return rows;
}

/** Accessible names of symbol keys (screen readers announce "left parenthesis", not "("). */
const SYMBOL_NAMES: Record<string, string> = {
  '(': 'left parenthesis',
  ')': 'right parenthesis',
  '[': 'left bracket',
  ']': 'right bracket',
  '{': 'left brace',
  '}': 'right brace',
  '<': 'less than',
  '>': 'greater than',
  ':': 'colon',
  ';': 'semicolon',
  '"': 'quotation mark',
  '`': 'backtick',
  '|': 'vertical bar',
  '\\': 'backslash',
};

/**
 * Passwords may use any printable character: the symbols layer of a password field has a second page (the
 * Shift key turns it), whose last key types a space.
 */
const PASSWORD_SYMBOLS_2 = ['(', ')', '[', ']', '{', '}', '<', '>', ':', ';', '"', '`', '|', '\\'];

function symbolRows(mode: KeyboardMode, page2: boolean): KeyDef[][] {
  const digits = '1234567890'.split('').map((c) => insert(c));
  // 10 digits + 18 symbols = the 4 × 7 grid of the letters layer (the keyboard keeps its size).
  const symbols =
    mode === 'url'
      ? [':', '/', '.', '-', '_', '?', '=', '&', '%', '~', '#', '@', '+', '!', '$', '*', ',', ';']
      : mode === 'search'
        ? ['&', "'", '-', ':', '!', '?', '.', ',', '(', ')', '#', '+', '/', '"', '$', '%', '@', '*']
        : ['@', '.', '-', '_', '+', '!', '#', '$', '%', '&', '*', '?', '=', '^', '~', '/', "'", ','];
  const keys =
    mode === 'password' && page2
      ? [
          ...PASSWORD_SYMBOLS_2.map((s) => insert(s, s, SYMBOL_NAMES[s])),
          { id: 'k:space', label: 'Space', action: 'space' as const, span: 4 },
        ]
      : symbols.map((s) => insert(s, s, SYMBOL_NAMES[s]));
  const all = [...digits, ...keys];
  if (keys.length < symbols.length) {
    // Spanning keys: lay out by width, not by count.
    const rows: KeyDef[][] = [];
    let row: KeyDef[] = [];
    let width = 0;
    for (const key of all) {
      row.push(key);
      width += key.span ?? 1;
      if (width >= KEYBOARD_COLUMNS) {
        rows.push(row);
        row = [];
        width = 0;
      }
    }
    if (row.length) rows.push(row);
    return rows;
  }
  const rows: KeyDef[][] = [];
  for (let i = 0; i < all.length; i += KEYBOARD_COLUMNS) rows.push(all.slice(i, i + KEYBOARD_COLUMNS));
  return rows;
}

/** Shortcut keys that type a whole chunk (".com", "https://"). */
function shortcutRow(mode: KeyboardMode): KeyDef[] {
  switch (mode) {
    case 'email':
      return [
        { ...insert('.com', '.com'), span: 2 },
        { ...insert('gmail.com', 'gmail.com'), span: 3 },
        { ...insert('.net', '.net'), span: 2 },
      ];
    case 'url':
      return [
        { ...insert('https://', 'https://'), span: 3 },
        { ...insert('.local', '.local'), span: 2 },
        { ...insert(':8080', ':8080'), span: 2 },
      ];
    default:
      return [];
  }
}

function controlRow(mode: KeyboardMode, state: KeyboardState): KeyDef[] {
  const layerKey: KeyDef = {
    id: 'layer',
    label: state.layer === 'letters' ? '123' : 'abc',
    action: 'layer',
    name: state.layer === 'letters' ? 'Numbers and symbols' : 'Letters',
  };
  const caseSensitive = mode === 'password';
  const shiftKey: KeyDef =
    state.layer === 'symbols'
      ? {
          id: 'shift',
          label: state.shift ? '#+=' : '()[]',
          action: 'shift',
          name: state.shift ? 'Symbols, page 1' : 'More symbols and space, page 2',
        }
      : { id: 'shift', label: state.shift ? 'abc' : 'ABC', action: 'shift', name: state.shift ? 'Lowercase' : 'Uppercase' };
  if (mode === 'search') {
    return [
      { id: 'space', label: 'Space', action: 'space', span: 3 },
      { id: 'delete', label: '⌫', action: 'delete', span: 2, name: 'Delete' },
      layerKey,
      { id: 'clear', label: 'Clear', action: 'clear' },
    ];
  }
  return [
    caseSensitive ? shiftKey : { id: 'space', label: 'Space', action: 'space' },
    layerKey,
    { id: 'delete', label: '⌫', action: 'delete', span: 2, name: 'Delete' },
    { id: 'clear', label: 'Clear', action: 'clear' },
    { id: 'submit', label: 'Next', action: 'submit', span: 2 },
  ];
}

export function keyboardRows(mode: KeyboardMode, state: KeyboardState): KeyDef[][] {
  const main =
    state.layer === 'letters'
      ? letterRows(state.shift && mode === 'password', mode)
      : symbolRows(mode, state.shift && mode === 'password');
  const shortcuts = shortcutRow(mode);
  return [...main, ...(shortcuts.length ? [shortcuts] : []), controlRow(mode, state)];
}

export interface KeyResult {
  value: string;
  state: KeyboardState;
  submit?: boolean;
}

/** Applies a key press to the text. */
export function applyKey(value: string, key: KeyDef, state: KeyboardState, maxLength = 256): KeyResult {
  switch (key.action) {
    case 'insert':
      return { value: (value + (key.text ?? '')).slice(0, maxLength), state };
    case 'space':
      return { value: (value + ' ').slice(0, maxLength), state };
    case 'delete':
      return { value: value.slice(0, -1), state };
    case 'clear':
      return { value: '', state };
    case 'shift':
      return { value, state: { ...state, shift: !state.shift } };
    case 'layer':
      // Each layer opens on its first page, in lower case.
      return { value, state: { layer: state.layer === 'letters' ? 'symbols' : 'letters', shift: false } };
    case 'submit':
      return { value, state, submit: true };
  }
}

/** A printable character typed on a hardware keyboard (browser preview, BT keyboards): accepted as-is. */
export function acceptsTypedCharacter(mode: KeyboardMode, char: string): boolean {
  if (char.length !== 1) return false;
  if (mode === 'search') return /[\p{L}\p{N} '&:!?.,()#-]/u.test(char);
  if (mode === 'url') return /[A-Za-z0-9:/._~?=&%#-]/.test(char);
  if (mode === 'email') return /[A-Za-z0-9@._+!#$%&*'-]/.test(char);
  return char >= ' ' && char !== '\u007f';
}
