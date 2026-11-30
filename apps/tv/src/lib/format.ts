/** Small display helpers of the TV app. Pure, unit tested. */

/** "https://watch.example.com/activate/" → "watch.example.com/activate" (what to type into a browser). */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

/** Remaining time as "14:05" (minutes:seconds), never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** The characters of a device code for the big code display ("BCDF-GH23" → ["B","C","D","F","-","G","H","2","3"]). */
export function codeCharacters(code: string): string[] {
  return code.toUpperCase().split('');
}

/** "Avery" → "A"; "" → "?" (avatar placeholder initial). */
export function initialOf(name: string): string {
  const first = name.trim().charAt(0);
  return first ? first.toUpperCase() : '?';
}

/** Masks a password for display, revealing nothing (or the last typed character when `revealLast`). */
export function maskPassword(value: string, revealLast = false): string {
  if (!value) return '';
  return revealLast ? '•'.repeat(value.length - 1) + value.slice(-1) : '•'.repeat(value.length);
}

/** "en" → "English" (falls back to the code). */
export function languageName(code: string | null | undefined, locale = 'en'): string {
  if (!code) return 'Unknown';
  try {
    const names = new Intl.DisplayNames([locale], { type: 'language' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}
