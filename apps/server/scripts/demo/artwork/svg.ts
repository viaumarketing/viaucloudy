import type { ArtMotif, Palette } from '../catalog/types';
import { MOTIFS, rng } from './motifs';

/**
 * SVG templates for the generated demo artwork. Brand palette gradients + abstract shapes + the title set in the
 * display font (Plus Jakarta Sans when installed, else Inter Display / Inter / any sans-serif).
 */

export const DISPLAY_FONT = "'Plus Jakarta Sans', 'Inter Display', Inter, 'DejaVu Sans', Arial, sans-serif";

export interface ArtSubject {
  title: string;
  palette: Palette;
  motif: ArtMotif;
  seed: number;
}

export const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Rough advance width of bold sans-serif text (em fraction per character). */
const AVG_CHAR_EM = 0.57;

/** Greedy word wrap into at most `maxLines`, shrinking the font until it fits `maxWidth`. */
export function fitText(text: string, maxWidth: number, startSize: number, maxLines: number): { lines: string[]; size: number } {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = startSize; size > 12; size = Math.floor(size * 0.92)) {
    const maxChars = Math.max(1, Math.floor(maxWidth / (size * AVG_CHAR_EM)));
    const lines: string[] = [];
    let current = '';
    let overflow = false;
    for (const word of words) {
      if (word.length > maxChars) overflow = true;
      const next = current ? `${current} ${word}` : word;
      if (next.length <= maxChars) current = next;
      else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    if (!overflow && lines.length <= maxLines) return { lines, size };
  }
  return { lines: [text], size: 12 };
}

function defs(p: Palette, w: number, h: number, angle: 'diag' | 'vertical' = 'diag'): string {
  const [x2, y2] = angle === 'diag' ? ['1', '1'] : ['0', '1'];
  return `<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="${x2}" y2="${y2}">
      <stop offset="0" stop-color="${p.from}"/><stop offset="0.55" stop-color="${p.to}"/><stop offset="1" stop-color="${p.base}"/>
    </linearGradient>
    <radialGradient id="accentGlow"><stop offset="0" stop-color="${p.accent}" stop-opacity="0.95"/><stop offset="1" stop-color="${p.accent}" stop-opacity="0"/></radialGradient>
    <linearGradient id="fadeBottom" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="${p.base}" stop-opacity="0"/><stop offset="1" stop-color="${p.base}" stop-opacity="0.92"/></linearGradient>
    <linearGradient id="fadeLeft" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${p.base}" stop-opacity="0.85"/><stop offset="0.6" stop-color="${p.base}" stop-opacity="0"/></linearGradient>
    <linearGradient id="logoFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="${p.accent}"/></linearGradient>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${Math.round(Math.min(w, h) / 40)}"/></filter>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="${Math.max(2, Math.round(h / 300))}" stdDeviation="${Math.max(2, Math.round(h / 200))}" flood-color="#000" flood-opacity="0.55"/></filter>
  </defs>`;
}

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

function scene(s: ArtSubject, w: number, h: number, seedOffset = 0): string {
  return `${defs(s.palette, w, h)}<rect width="${w}" height="${h}" fill="url(#bg)"/>${MOTIFS[s.motif](s.palette, rng(s.seed + seedOffset), w, h)}`;
}

function textBlock(lines: string[], size: number, x: number, lastBaseline: number, anchor: 'start' | 'middle', fill = '#F4F6FB'): string {
  const lineHeight = size * 1.05;
  return lines
    .map((line, i) => {
      const y = lastBaseline - (lines.length - 1 - i) * lineHeight;
      return `<text x="${x}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-family="${DISPLAY_FONT}" font-weight="800" font-size="${size}" letter-spacing="${(-size * 0.01).toFixed(1)}" fill="${fill}" filter="url(#shadow)">${escapeXml(line)}</text>`;
    })
    .join('');
}

/** 2:3 poster with the title. `label` adds a small line under it (e.g. "Season 2"). */
export function posterSvg(s: ArtSubject, label?: string, w = 1000, h = 1500): string {
  const { lines, size } = fitText(s.title, w * 0.84, Math.round(w * 0.16), 3);
  const bottom = h * (label ? 0.86 : 0.9);
  const labelEl = label
    ? `<text x="${w / 2}" y="${(h * 0.93).toFixed(0)}" text-anchor="middle" font-family="${DISPLAY_FONT}" font-weight="700" font-size="${Math.round(w * 0.05)}" letter-spacing="6" fill="${s.palette.accent}">${escapeXml(label.toUpperCase())}</text>`
    : '';
  return svg(w, h, `${scene(s, w, h)}<rect width="${w}" height="${h}" fill="url(#fadeBottom)"/>${textBlock(lines, size, w / 2, bottom, 'middle')}${labelEl}`);
}

/** 16:9 backdrop without text (clients draw the logo / title over it); darker on the left for legibility. */
export function backdropSvg(s: ArtSubject, w = 1920, h = 1080, seedOffset = 0): string {
  return svg(w, h, `${scene(s, w, h, seedOffset)}<rect width="${w}" height="${h}" fill="url(#fadeLeft)"/><rect width="${w}" height="${h}" fill="url(#fadeBottom)" opacity="0.6"/>`);
}

/** 16:9 card art with the title in the lower left (landscape rows). */
export function thumbSvg(s: ArtSubject, w = 1280, h = 720): string {
  const { lines, size } = fitText(s.title, w * 0.7, Math.round(h * 0.16), 2);
  return svg(w, h, `${scene(s, w, h, 7)}<rect width="${w}" height="${h}" fill="url(#fadeBottom)"/>${textBlock(lines, size, Math.round(w * 0.06), h * 0.86, 'start')}`);
}

/** Transparent title logo with an accent underline; the store trims the transparent margin. */
export function logoSvg(s: ArtSubject): { svg: string; width: number; height: number } {
  const size = 160;
  const { lines } = fitText(s.title, size * AVG_CHAR_EM * 16, size, 2);
  const longest = Math.max(...lines.map((l) => l.length));
  const width = Math.ceil(longest * size * AVG_CHAR_EM + size * 0.6);
  const height = Math.ceil(lines.length * size * 1.05 + size * 0.75);
  const bar = `<rect x="${(width * 0.3).toFixed(0)}" y="${(height - size * 0.14).toFixed(0)}" width="${(width * 0.4).toFixed(0)}" height="${Math.round(size * 0.05)}" rx="${Math.round(size * 0.025)}" fill="${s.palette.accent}" opacity="0.9"/>`;
  const body = `${defs(s.palette, width, height, 'vertical')}${textBlock(lines, size, width / 2, height - size * 0.45, 'middle', 'url(#logoFill)')}${bar}`;
  return { svg: svg(width, height, body), width, height };
}

/** Episode still: the show's scene re-rolled per episode (colors and shapes vary), no text. */
export function stillSvg(s: ArtSubject, variant: number, w = 1280, h = 720): string {
  const p = variant % 2 ? { ...s.palette, from: s.palette.to, to: s.palette.from } : s.palette;
  const r = rng(s.seed + variant * 7919);
  const glows = Array.from({ length: 3 }, () => {
    const rad = (0.12 + r() * 0.2) * h;
    return `<circle cx="${(r() * w).toFixed(1)}" cy="${(r() * h).toFixed(1)}" r="${rad.toFixed(1)}" fill="${p.accent}" opacity="${(0.15 + r() * 0.25).toFixed(2)}" filter="url(#soft)"/>`;
  }).join('');
  const body = `${scene({ ...s, palette: p }, w, h, 101 * variant)}${glows}<rect width="${w}" height="${h}" fill="url(#fadeBottom)" opacity="0.5"/>`;
  return svg(w, h, body);
}

/** Abstract head-and-shoulders portrait on a brand gradient (2:3, like provider profile images). */
export function headshotSvg(p: Palette, seed: number, w = 500, h = 750): string {
  const r = rng(seed);
  const cx = w / 2 + (r() - 0.5) * w * 0.08;
  const headR = w * (0.17 + r() * 0.03);
  const headY = h * 0.42;
  const shoulders = `M ${(cx - w * 0.42).toFixed(1)} ${h} C ${(cx - w * 0.4).toFixed(1)} ${(h * 0.7).toFixed(1)} ${(cx - w * 0.2).toFixed(1)} ${(h * 0.64).toFixed(1)} ${cx.toFixed(1)} ${(h * 0.64).toFixed(1)} C ${(cx + w * 0.2).toFixed(1)} ${(h * 0.64).toFixed(1)} ${(cx + w * 0.4).toFixed(1)} ${(h * 0.7).toFixed(1)} ${(cx + w * 0.42).toFixed(1)} ${h} Z`;
  const body = `${defs(p, w, h)}<rect width="${w}" height="${h}" fill="url(#bg)"/>
    <circle cx="${(w * r()).toFixed(1)}" cy="${(h * 0.2).toFixed(1)}" r="${(w * 0.35).toFixed(1)}" fill="url(#accentGlow)" opacity="0.5"/>
    <path d="${shoulders}" fill="${p.base}" opacity="0.88"/>
    <rect x="${(cx - headR * 0.42).toFixed(1)}" y="${(headY + headR * 0.6).toFixed(1)}" width="${(headR * 0.84).toFixed(1)}" height="${(h * 0.12).toFixed(1)}" fill="${p.base}" opacity="0.88"/>
    <circle cx="${cx.toFixed(1)}" cy="${headY.toFixed(1)}" r="${headR.toFixed(1)}" fill="${p.base}" opacity="0.92"/>
    <circle cx="${(cx - headR * 0.35).toFixed(1)}" cy="${(headY - headR * 0.35).toFixed(1)}" r="${(headR * 0.5).toFixed(1)}" fill="#FFFFFF" opacity="0.06"/>`;
  return svg(w, h, body);
}
