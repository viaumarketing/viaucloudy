/** SubRip text for the demo clips: a few generic, original lines per language, one every few seconds. */

const LINES: Record<string, string[]> = {
  en: [
    'Did you hear that?',
    'Keep the light on until I get back.',
    'We don’t have much time.',
    'Look — over there!',
    'I’ve seen this place before.',
    'Whatever happens, we stay together.',
    'That shouldn’t be possible.',
    'Then let’s find out.',
  ],
  es: [
    '¿Oíste eso?',
    'Deja la luz encendida hasta que vuelva.',
    'No tenemos mucho tiempo.',
    '¡Mira, allí!',
    'Ya he estado aquí antes.',
    'Pase lo que pase, seguimos juntos.',
    'Eso no debería ser posible.',
    'Entonces averigüémoslo.',
  ],
  fr: [
    'Tu as entendu ?',
    'Garde la lumière allumée jusqu’à mon retour.',
    'On n’a pas beaucoup de temps.',
    'Regarde, là-bas !',
    'J’ai déjà vu cet endroit.',
    'Quoi qu’il arrive, on reste ensemble.',
    'Ça ne devrait pas être possible.',
    'Alors allons voir.',
  ],
};

/** Sound cues for SDH (hearing impaired) tracks. */
const SDH_CUES = ['[soft wind]', '[distant thunder]', '[footsteps approaching]', '[door creaks]', '[music swells]', '[gentle rain]'];

/** ISO 639-2 → the 639-1 key used above (unknown languages fall back to English lines). */
const TO_639_1: Record<string, string> = { eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', jpn: 'en' };

const timestamp = (sec: number): string => {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rest = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)},${p(rest, 3)}`;
};

export interface SrtOptions {
  /** ISO 639-1 or 639-2 language. */
  language: string;
  durationSec: number;
  /** Shown in the first cue so viewers can tell tracks apart. */
  title: string;
  sdh?: boolean;
}

/** One cue every 4 seconds (2.5 s on screen), starting at 1 s; at least one cue. */
export function buildSrt(opts: SrtOptions): string {
  const key = TO_639_1[opts.language] ?? (LINES[opts.language] ? opts.language : 'en');
  const lines = LINES[key]!;
  const cues: string[] = [];
  let n = 0;
  for (let start = 1; start + 1 < opts.durationSec; start += 4) {
    const end = Math.min(start + 2.5, opts.durationSec - 0.5);
    let text = n === 0 ? `${opts.title} [${key.toUpperCase()}]` : lines[(n - 1) % lines.length]!;
    if (opts.sdh && n > 0) text = `${SDH_CUES[(n - 1) % SDH_CUES.length]}\n${text}`;
    n++;
    cues.push(`${n}\n${timestamp(start)} --> ${timestamp(end)}\n${text}\n`);
  }
  // Very short clips still get their title cue (an empty file would count as missing in the media cache).
  if (cues.length === 0) cues.push(`1\n${timestamp(0)} --> ${timestamp(Math.max(0.5, opts.durationSec - 0.1))}\n${opts.title} [${key.toUpperCase()}]\n`);
  return cues.join('\n');
}
