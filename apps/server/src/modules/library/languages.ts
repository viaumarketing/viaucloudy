/**
 * Language code normalisation for embedded streams (ffprobe `tags.language`, usually ISO 639-2) and sidecar
 * subtitle names (`Movie.en.srt`, `Movie.eng.forced.srt`, `Movie.English.srt`, `Movie.pt-BR.srt`).
 *
 * Canonical form: ISO 639-1 lower-case ("en"), plus an optional region (upper-case, "pt-BR", "es-419") or
 * script subtag (title-case, "zh-Hant"). Languages without a 639-1 code keep their 639-2 code ("fil").
 */

/** [ISO 639-1, ISO 639-2/B, ISO 639-2/T | null, ...lower-case names (English first, then native/alt)] */
type LanguageRow = readonly [string, string, string | null, ...string[]];

const LANGUAGES: readonly LanguageRow[] = [
  ['en', 'eng', null, 'english'],
  ['es', 'spa', null, 'spanish', 'español', 'espanol', 'castellano', 'castilian'],
  ['fr', 'fre', 'fra', 'french', 'français', 'francais'],
  ['de', 'ger', 'deu', 'german', 'deutsch'],
  ['it', 'ita', null, 'italian', 'italiano'],
  ['pt', 'por', null, 'portuguese', 'português', 'portugues'],
  ['nl', 'dut', 'nld', 'dutch', 'nederlands', 'flemish'],
  ['sv', 'swe', null, 'swedish', 'svenska'],
  ['no', 'nor', null, 'norwegian', 'norsk'],
  ['nb', 'nob', null, 'bokmal', 'bokmål', 'norwegian bokmal'],
  ['nn', 'nno', null, 'nynorsk', 'norwegian nynorsk'],
  ['da', 'dan', null, 'danish', 'dansk'],
  ['fi', 'fin', null, 'finnish', 'suomi'],
  ['is', 'ice', 'isl', 'icelandic', 'íslenska'],
  ['pl', 'pol', null, 'polish', 'polski'],
  ['cs', 'cze', 'ces', 'czech', 'čeština', 'cestina'],
  ['sk', 'slo', 'slk', 'slovak', 'slovenčina'],
  ['hu', 'hun', null, 'hungarian', 'magyar'],
  ['ro', 'rum', 'ron', 'romanian', 'română', 'romana'],
  ['bg', 'bul', null, 'bulgarian'],
  ['hr', 'hrv', null, 'croatian', 'hrvatski'],
  ['sr', 'srp', null, 'serbian', 'srpski'],
  ['sl', 'slv', null, 'slovenian', 'slovene', 'slovenščina'],
  ['bs', 'bos', null, 'bosnian'],
  ['mk', 'mac', 'mkd', 'macedonian'],
  ['sq', 'alb', 'sqi', 'albanian'],
  ['el', 'gre', 'ell', 'greek', 'ελληνικά'],
  ['tr', 'tur', null, 'turkish', 'türkçe', 'turkce'],
  ['ru', 'rus', null, 'russian', 'русский'],
  ['uk', 'ukr', null, 'ukrainian', 'українська'],
  ['be', 'bel', null, 'belarusian'],
  ['lt', 'lit', null, 'lithuanian'],
  ['lv', 'lav', null, 'latvian'],
  ['et', 'est', null, 'estonian'],
  ['ar', 'ara', null, 'arabic', 'العربية'],
  ['he', 'heb', null, 'hebrew', 'עברית'],
  ['fa', 'per', 'fas', 'persian', 'farsi'],
  ['ur', 'urd', null, 'urdu'],
  ['hi', 'hin', null, 'hindi'],
  ['bn', 'ben', null, 'bengali', 'bangla'],
  ['ta', 'tam', null, 'tamil'],
  ['te', 'tel', null, 'telugu'],
  ['ml', 'mal', null, 'malayalam'],
  ['kn', 'kan', null, 'kannada'],
  ['mr', 'mar', null, 'marathi'],
  ['gu', 'guj', null, 'gujarati'],
  ['pa', 'pan', null, 'punjabi'],
  ['th', 'tha', null, 'thai'],
  ['vi', 'vie', null, 'vietnamese', 'tiếng việt'],
  ['id', 'ind', null, 'indonesian', 'bahasa indonesia'],
  ['ms', 'may', 'msa', 'malay', 'bahasa melayu'],
  ['tl', 'tgl', null, 'tagalog'],
  ['zh', 'chi', 'zho', 'chinese', 'mandarin', '中文'],
  ['ja', 'jpn', null, 'japanese', '日本語'],
  ['ko', 'kor', null, 'korean', '한국어'],
  ['ca', 'cat', null, 'catalan', 'català'],
  ['eu', 'baq', 'eus', 'basque', 'euskara'],
  ['gl', 'glg', null, 'galician', 'galego'],
  ['cy', 'wel', 'cym', 'welsh'],
  ['ga', 'gle', null, 'irish'],
  ['la', 'lat', null, 'latin'],
  ['af', 'afr', null, 'afrikaans'],
  ['sw', 'swa', null, 'swahili'],
  ['ka', 'geo', 'kat', 'georgian'],
  ['hy', 'arm', 'hye', 'armenian'],
  ['az', 'aze', null, 'azerbaijani'],
  ['kk', 'kaz', null, 'kazakh'],
  ['uz', 'uzb', null, 'uzbek'],
  ['mn', 'mon', null, 'mongolian'],
  ['km', 'khm', null, 'khmer'],
  ['lo', 'lao', null, 'lao'],
  ['my', 'bur', 'mya', 'burmese'],
  ['ne', 'nep', null, 'nepali'],
  ['si', 'sin', null, 'sinhala', 'sinhalese'],
  ['am', 'amh', null, 'amharic'],
  ['so', 'som', null, 'somali'],
  ['yo', 'yor', null, 'yoruba'],
  ['zu', 'zul', null, 'zulu'],
  ['eo', 'epo', null, 'esperanto'],
];

/** Codes/names that carry a region or script (subtitle sites and release groups use these). */
const SPECIAL: Record<string, string> = {
  pob: 'pt-BR', // OpenSubtitles code for Brazilian Portuguese
  brazilian: 'pt-BR',
  'brazilian portuguese': 'pt-BR',
  'portuguese (brazil)': 'pt-BR',
  'portuguese brazil': 'pt-BR',
  'portuguese (brazilian)': 'pt-BR',
  'pt br': 'pt-BR',
  latino: 'es-419',
  'latin american spanish': 'es-419',
  'spanish (latin america)': 'es-419',
  'spanish latin america': 'es-419',
  'es la': 'es-419',
  chs: 'zh-Hans',
  'chi sim': 'zh-Hans',
  'simplified chinese': 'zh-Hans',
  'chinese (simplified)': 'zh-Hans',
  cht: 'zh-Hant',
  'chi tra': 'zh-Hant',
  'traditional chinese': 'zh-Hant',
  'chinese (traditional)': 'zh-Hant',
  fil: 'fil',
  filipino: 'fil',
  cantonese: 'yue',
  yue: 'yue',
};

/** Tags that mean "no / unknown language". */
const UNDETERMINED = new Set(['und', 'unk', 'unknown', 'mis', 'mul', 'zxx', 'qaa', 'none', '']);

const BY_KEY = new Map<string, string>();
for (const [iso1, b, t, ...names] of LANGUAGES) {
  BY_KEY.set(iso1, iso1);
  BY_KEY.set(b, iso1);
  if (t) BY_KEY.set(t, iso1);
  for (const n of names) BY_KEY.set(n, iso1);
}

function formatSubtag(sub: string): string | null {
  if (/^[a-z]{2}$/i.test(sub)) return sub.toUpperCase(); // region: BR, US
  if (/^\d{3}$/.test(sub)) return sub; // UN M.49 region: 419
  if (/^[a-z]{4}$/i.test(sub)) return sub[0]!.toUpperCase() + sub.slice(1).toLowerCase(); // script: Hant
  return null;
}

/**
 * Strict lookup used for filename tokens: returns a canonical code only for known languages
 * (`"eng"` → `"en"`, `"English"` → `"en"`, `"pt-br"` → `"pt-BR"`), otherwise null.
 */
export function detectLanguage(token: string): string | null {
  const key = token
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .replace(/\s*-\s*/g, '-');
  if (!key) return null;
  const special = SPECIAL[key] ?? SPECIAL[key.replace(/-/g, ' ')];
  if (special) return special;
  const direct = BY_KEY.get(key);
  if (direct) return direct;
  const m = /^([a-z]{2,3})[- ]([a-z0-9]{2,8})$/i.exec(key);
  if (m) {
    const base = BY_KEY.get(m[1]!);
    const sub = formatSubtag(m[2]!);
    if (base && sub) return `${base}-${sub}`;
  }
  return null;
}

/**
 * Lenient normalisation for stream language tags (ffprobe): known languages become canonical, other
 * 2-3 letter codes are kept lower-case, undetermined/garbage → null.
 */
export function normalizeLanguageTag(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const raw = tag.trim().toLowerCase();
  if (UNDETERMINED.has(raw)) return null;
  const known = detectLanguage(raw);
  if (known) return known;
  return /^[a-z]{2,3}$/.test(raw) ? raw : null;
}
