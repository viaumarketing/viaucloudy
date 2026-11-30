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

/** Masks a password for display (all dots, or all but the last typed character). */
export function maskPassword(value: string, revealLast = false): string {
  if (!value) return '';
  return revealLast ? '•'.repeat(value.length - 1) + value.slice(-1) : '•'.repeat(value.length);
}

/** Names of the languages the demo and most libraries use, for engines without `Intl.DisplayNames` (Chromium < 81). */
const LANGUAGES: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  nl: 'Dutch',
  sv: 'Swedish',
  da: 'Danish',
  no: 'Norwegian',
  fi: 'Finnish',
  pl: 'Polish',
  ru: 'Russian',
  tr: 'Turkish',
  ar: 'Arabic',
  he: 'Hebrew',
  hi: 'Hindi',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  jpn: 'Japanese',
  eng: 'English',
  spa: 'Spanish',
  fra: 'French',
  fre: 'French',
  deu: 'German',
  ger: 'German',
  ita: 'Italian',
};

/** "en" → "English" (falls back to the code; null → "Unknown"). */
export function languageName(code: string | null | undefined, locale = 'en'): string {
  if (!code) return 'Unknown';
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
    if (DisplayNames) {
      const name = new DisplayNames([locale], { type: 'language' }).of(code);
      if (name && name !== code) return name;
    }
  } catch {
    // Unknown code: fall through.
  }
  return LANGUAGES[code.toLowerCase()] ?? code;
}

/** "3 seasons" / "1 season". */
export function seasonsLabel(count: number | null | undefined): string | null {
  if (!count) return null;
  return `${count} ${count === 1 ? 'season' : 'seasons'}`;
}

/** "Coming Dec 3" style date for an announced episode (local time). */
export function shortDate(iso: string | null | undefined, locale = 'en-US'): string | null {
  if (!iso) return null;
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Joins the non-empty parts with a middle dot ("2021 · PG · 1h 52m"). */
export function metaLine(parts: Array<string | number | null | undefined | false>): string {
  return parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '').join(' · ');
}
