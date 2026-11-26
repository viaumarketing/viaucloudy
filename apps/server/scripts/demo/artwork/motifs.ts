import type { ArtMotif, Palette } from '../catalog/types';

/** Small deterministic PRNG (mulberry32) so the same title always gets the same picture. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n: number) => n.toFixed(1);

type MotifFn = (p: Palette, r: () => number, w: number, h: number) => string;

const orbs: MotifFn = (p, r, w, h) => {
  const colors = [p.accent, p.from, p.to];
  return Array.from({ length: 9 }, (_, i) => {
    const rad = (0.08 + r() * 0.22) * Math.min(w, h);
    return `<circle cx="${f(r() * w)}" cy="${f(r() * h)}" r="${f(rad)}" fill="${colors[i % 3]}" opacity="${f(0.25 + r() * 0.5)}" filter="url(#soft)"/>`;
  }).join('');
};

const waves: MotifFn = (p, r, w, h) =>
  Array.from({ length: 6 }, (_, i) => {
    const y = h * (0.35 + i * 0.11);
    const amp = h * (0.04 + r() * 0.06);
    const d = `M0 ${f(y)} Q ${f(w * 0.25)} ${f(y - amp)} ${f(w * 0.5)} ${f(y)} T ${f(w)} ${f(y)} V ${h} H 0 Z`;
    return `<path d="${d}" fill="${i % 2 ? p.from : p.to}" opacity="${f(0.12 + i * 0.06)}"/>`;
  }).join('');

const peaks: MotifFn = (p, r, w, h) => {
  const sun = `<circle cx="${f(w * (0.6 + r() * 0.25))}" cy="${f(h * 0.3)}" r="${f(Math.min(w, h) * 0.12)}" fill="${p.accent}" opacity="0.8" filter="url(#soft)"/>`;
  const layers = [0, 1, 2].map((layer) => {
    const base = h * (0.55 + layer * 0.13);
    const pts: string[] = [`0,${h}`, `0,${f(base)}`];
    const steps = 5 + layer * 2;
    for (let i = 1; i < steps; i++) pts.push(`${f((w * i) / steps)},${f(base - h * (0.08 + r() * 0.2) * (1 - layer * 0.25))}`);
    pts.push(`${w},${f(base)}`, `${w},${h}`);
    return `<polygon points="${pts.join(' ')}" fill="${layer === 2 ? p.base : layer ? p.to : p.from}" opacity="${f(0.55 + layer * 0.2)}"/>`;
  });
  return sun + layers.join('');
};

const rings: MotifFn = (p, r, w, h) => {
  const cx = w * (0.55 + r() * 0.3);
  const cy = h * (0.3 + r() * 0.25);
  const R = Math.min(w, h) * 0.18;
  const ringEls = Array.from({ length: 5 }, (_, i) => {
    const rx = R * (1.5 + i * 0.45);
    return `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(rx * 0.28)}" fill="none" stroke="${i % 2 ? p.accent : p.to}" stroke-width="${f(2 + i)}" opacity="${f(0.7 - i * 0.1)}" transform="rotate(-14 ${f(cx)} ${f(cy)})"/>`;
  });
  return `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}" fill="url(#accentGlow)"/>${ringEls.join('')}`;
};

const rays: MotifFn = (p, r, w, h) => {
  const cx = w * (0.3 + r() * 0.4);
  const cy = h * 0.15;
  const len = Math.hypot(w, h);
  return Array.from({ length: 12 }, (_, i) => {
    const a = (Math.PI * (0.15 + (i / 12) * 0.7)) + (r() - 0.5) * 0.05;
    const spread = 0.025 + r() * 0.03;
    const x1 = cx + Math.cos(a - spread) * len;
    const y1 = cy + Math.sin(a - spread) * len;
    const x2 = cx + Math.cos(a + spread) * len;
    const y2 = cy + Math.sin(a + spread) * len;
    return `<polygon points="${f(cx)},${f(cy)} ${f(x1)},${f(y1)} ${f(x2)},${f(y2)}" fill="${i % 2 ? p.accent : p.from}" opacity="${f(0.08 + r() * 0.14)}"/>`;
  }).join('');
};

const grid: MotifFn = (p, r, w, h) => {
  const horizon = h * (0.5 + r() * 0.15);
  const lines: string[] = [];
  for (let i = 0; i <= 14; i++) {
    const x = (w * i) / 14;
    lines.push(`<line x1="${f(w / 2 + (x - w / 2) * 0.15)}" y1="${f(horizon)}" x2="${f(x * 2 - w / 2)}" y2="${h}" stroke="${p.accent}" stroke-width="2" opacity="0.35"/>`);
  }
  for (let i = 1; i <= 8; i++) {
    const y = horizon + (h - horizon) * (i / 8) ** 1.8;
    lines.push(`<line x1="0" y1="${f(y)}" x2="${w}" y2="${f(y)}" stroke="${p.accent}" stroke-width="2" opacity="0.3"/>`);
  }
  const sun = `<circle cx="${f(w * (0.35 + r() * 0.3))}" cy="${f(horizon)}" r="${f(Math.min(w, h) * 0.2)}" fill="url(#accentGlow)"/>`;
  return sun + lines.join('');
};

const stars: MotifFn = (p, r, w, h) => {
  const dots = Array.from({ length: 70 }, () => `<circle cx="${f(r() * w)}" cy="${f(r() * h)}" r="${f(1 + r() * 2.5)}" fill="#F4F6FB" opacity="${f(0.3 + r() * 0.6)}"/>`);
  const sparkles = Array.from({ length: 5 }, () => {
    const x = r() * w;
    const y = r() * h * 0.7;
    const s = Math.min(w, h) * (0.02 + r() * 0.04);
    return `<path d="M${f(x)} ${f(y - s)} Q ${f(x)} ${f(y)} ${f(x + s)} ${f(y)} Q ${f(x)} ${f(y)} ${f(x)} ${f(y + s)} Q ${f(x)} ${f(y)} ${f(x - s)} ${f(y)} Q ${f(x)} ${f(y)} ${f(x)} ${f(y - s)} Z" fill="${p.accent}" opacity="0.9"/>`;
  });
  return dots.join('') + sparkles.join('');
};

const moon: MotifFn = (p, r, w, h) => {
  const cx = w * (0.6 + r() * 0.2);
  const cy = h * 0.32;
  const R = Math.min(w, h) * 0.22;
  const craters = Array.from({ length: 6 }, () => {
    const a = r() * Math.PI * 2;
    const d = r() * R * 0.7;
    return `<circle cx="${f(cx + Math.cos(a) * d)}" cy="${f(cy + Math.sin(a) * d)}" r="${f(R * (0.06 + r() * 0.12))}" fill="${p.base}" opacity="0.25"/>`;
  });
  return stars(p, r, w, h) + `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * 1.4)}" fill="${p.accent}" opacity="0.12" filter="url(#soft)"/><circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R)}" fill="${p.to}"/>${craters.join('')}`;
};

const kites: MotifFn = (p, r, w, h) =>
  Array.from({ length: 6 }, (_, i) => {
    const x = w * (0.1 + r() * 0.8);
    const y = h * (0.1 + r() * 0.45);
    const s = Math.min(w, h) * (0.05 + r() * 0.06);
    const color = [p.accent, p.from, p.to][i % 3];
    const tail = `M${f(x)} ${f(y + s * 1.6)} q ${f(s * 0.4)} ${f(s)} 0 ${f(s * 2)} t 0 ${f(s * 2)}`;
    return `<g transform="rotate(${f((r() - 0.5) * 40)} ${f(x)} ${f(y)})"><polygon points="${f(x)},${f(y - s)} ${f(x + s)},${f(y)} ${f(x)},${f(y + s * 1.6)} ${f(x - s)},${f(y)}" fill="${color}" opacity="0.85"/><path d="${tail}" stroke="#F4F6FB" stroke-width="3" fill="none" opacity="0.6"/></g>`;
  }).join('');

const leaves: MotifFn = (p, r, w, h) =>
  Array.from({ length: 16 }, (_, i) => {
    const x = r() * w;
    const y = r() * h;
    const s = Math.min(w, h) * (0.04 + r() * 0.08);
    return `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(s)}" ry="${f(s * 0.38)}" fill="${i % 3 ? p.from : p.accent}" opacity="${f(0.2 + r() * 0.45)}" transform="rotate(${f(r() * 180)} ${f(x)} ${f(y)})"/>`;
  }).join('');

export const MOTIFS: Record<ArtMotif, MotifFn> = { orbs, waves, peaks, rings, rays, grid, moon, kites, leaves, stars };
