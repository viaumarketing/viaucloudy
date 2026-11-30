/**
 * TV sign-in codes ("BCDF-GH23"): two groups of four letters/digits. The server normalises any input (case,
 * spaces, dashes), so the field accepts whatever people type or paste and shows it in the canonical form.
 */

export const USER_CODE_GROUP = 4;
export const USER_CODE_LENGTH = USER_CODE_GROUP * 2;

/** Letters and digits only, upper-cased, at most 8 ("bcdf gh23", "BCDF-GH23", "bcdfgh23" → "BCDFGH23"). */
export function normalizeUserCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, USER_CODE_LENGTH);
}

/** "BCDFGH23" → "BCDF-GH23"; partial input keeps growing naturally ("BCD", "BCDF", "BCDF-G"). */
export function formatUserCode(input: string): string {
  const chars = normalizeUserCode(input);
  return chars.length > USER_CODE_GROUP
    ? `${chars.slice(0, USER_CODE_GROUP)}-${chars.slice(USER_CODE_GROUP)}`
    : chars;
}

export const isCompleteUserCode = (input: string): boolean => normalizeUserCode(input).length === USER_CODE_LENGTH;

/**
 * Where the caret belongs after reformatting: after the same number of code characters as before it in the raw
 * input (so typing or deleting in the middle does not jump to the end).
 */
export function caretAfterFormat(raw: string, caret: number): number {
  const before = normalizeUserCode(raw.slice(0, Math.max(0, caret))).length;
  return before > USER_CODE_GROUP ? before + 1 : before;
}

/**
 * The code from a link / QR code (`/activate?code=BCDF-GH23`), when it looks like one; anything else is ignored
 * rather than shown in the field.
 */
export function codeFromParam(value: string | null | undefined): string | null {
  if (!value || value.length > 32) return null;
  const chars = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return chars.length === USER_CODE_LENGTH ? formatUserCode(chars) : null;
}

/** "4:59" for a countdown in seconds. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
