/**
 * Locale helpers. Libraries store ISO-639-1 languages ("en", "pt-BR") and ISO-3166-1 alpha-2 countries ("US").
 * TMDB speaks the same codes; TheTVDB uses 3-letter language codes ("eng", "fra") and lower-case alpha-3
 * country codes ("usa", "gbr").
 */

/** ISO-639-1 → TVDB language code (ISO-639-2/T, as used by TVDB). */
const LANG_2_TO_3: Record<string, string> = {
  en: 'eng', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', sv: 'swe', da: 'dan', no: 'nor',
  nb: 'nor', fi: 'fin', pl: 'pol', cs: 'ces', sk: 'slk', hu: 'hun', ro: 'ron', bg: 'bul', el: 'ell', tr: 'tur',
  ru: 'rus', uk: 'ukr', he: 'heb', ar: 'ara', fa: 'fas', hi: 'hin', bn: 'ben', ta: 'tam', te: 'tel', th: 'tha',
  vi: 'vie', id: 'ind', ms: 'msa', zh: 'zho', ja: 'jpn', ko: 'kor', hr: 'hrv', sr: 'srp', sl: 'slv', et: 'est',
  lv: 'lav', lt: 'lit', is: 'isl', ga: 'gle', ca: 'cat', eu: 'eus', gl: 'glg', tl: 'tgl',
};

const LANG_3_TO_2: Record<string, string> = Object.fromEntries(Object.entries(LANG_2_TO_3).map(([k, v]) => [v, k]));
// Bibliographic variants that occasionally appear in TVDB data.
Object.assign(LANG_3_TO_2, { fre: 'fr', ger: 'de', dut: 'nl', chi: 'zh', cze: 'cs', gre: 'el', per: 'fa', rum: 'ro', nob: 'no' });

/** ISO-3166-1 alpha-2 → alpha-3 (TVDB content ratings / countries). */
const COUNTRY_2_TO_3: Record<string, string> = {
  US: 'usa', GB: 'gbr', CA: 'can', AU: 'aus', NZ: 'nzl', IE: 'irl', DE: 'deu', AT: 'aut', CH: 'che', FR: 'fra',
  BE: 'bel', NL: 'nld', LU: 'lux', ES: 'esp', PT: 'prt', IT: 'ita', SE: 'swe', NO: 'nor', DK: 'dnk', FI: 'fin',
  IS: 'isl', PL: 'pol', CZ: 'cze', SK: 'svk', HU: 'hun', RO: 'rou', BG: 'bgr', GR: 'grc', TR: 'tur', RU: 'rus',
  UA: 'ukr', IL: 'isr', AE: 'are', SA: 'sau', EG: 'egy', ZA: 'zaf', NG: 'nga', IN: 'ind', PK: 'pak', BD: 'bgd',
  TH: 'tha', VN: 'vnm', ID: 'idn', MY: 'mys', SG: 'sgp', PH: 'phl', CN: 'chn', HK: 'hkg', TW: 'twn', JP: 'jpn',
  KR: 'kor', MX: 'mex', BR: 'bra', AR: 'arg', CL: 'chl', CO: 'col', PE: 'per', VE: 'ven', HR: 'hrv', RS: 'srb',
  SI: 'svn', EE: 'est', LV: 'lva', LT: 'ltu',
};
const COUNTRY_3_TO_2: Record<string, string> = Object.fromEntries(Object.entries(COUNTRY_2_TO_3).map(([k, v]) => [v, k]));

/** "pt-BR" → "pt", "EN" → "en". */
export const baseLanguage = (lang: string): string => lang.trim().slice(0, 2).toLowerCase();

/** "en" → "eng" (TVDB). Unknown codes fall back to English. */
export const toTvdbLanguage = (lang: string): string => LANG_2_TO_3[baseLanguage(lang)] ?? 'eng';

/** "eng" → "en". Two-letter input passes through; unknown → null. */
export function fromTvdbLanguage(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.trim().toLowerCase();
  if (c.length === 2) return c;
  return LANG_3_TO_2[c] ?? null;
}

/** "US" → "usa". */
export const toAlpha3Country = (country: string): string | null => COUNTRY_2_TO_3[country.trim().toUpperCase()] ?? null;

/** "usa" → "US". Two-letter input passes through (upper-cased); unknown → null. */
export function fromAlpha3Country(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.trim();
  if (c.length === 2) return c.toUpperCase();
  return COUNTRY_3_TO_2[c.toLowerCase()] ?? null;
}

/** Ordered, de-duplicated language preference: library language, then English. */
export function languagePreference(lang: string): string[] {
  const base = baseLanguage(lang);
  return base === 'en' ? ['en'] : [base, 'en'];
}
