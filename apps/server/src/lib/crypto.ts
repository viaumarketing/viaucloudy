import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** URL-safe random token (default 32 bytes ≈ 43 chars). */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

/** Unambiguous alphabet for codes humans type on a TV/phone (no vowels, no 0/O/1/I/L). */
const CODE_ALPHABET = 'BCDFGHJKMNPQRSTVWXZ23456789';

/** e.g. "BCDF-GH23" */
export function humanCode(groups = 2, groupLength = 4): string {
  const parts: string[] = [];
  for (let g = 0; g < groups; g++) {
    let part = '';
    for (let i = 0; i < groupLength; i++) part += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    parts.push(part);
  }
  return parts.join('-');
}

/** Normalises user input ("bcdf gh23", "BCDFGH23") into canonical "BCDF-GH23". */
export function normalizeHumanCode(input: string, groupLength = 4): string {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += groupLength) out.push(raw.slice(i, i + groupLength));
  return out.join('-');
}
