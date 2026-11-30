import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Generated brand art for the storefront: abstract "poster" scenes and miniature app screens drawn from the
 * ViauCloudy palette. The catalog needs a sign-in, so public pages never show real artwork — these scenes stand
 * in for it. Everything is deterministic (seeded), so server and client render the same SVG.
 */

export type SceneKind = 'dunes' | 'orbit' | 'waves' | 'peaks' | 'skyline' | 'aurora';

interface Palette {
  /** Sky gradient, top → bottom. */
  sky: [string, string];
  /** Sun / moon / planet. */
  glow: string;
  /** Layers from back to front. */
  layers: [string, string, string];
}

const PALETTES: Palette[] = [
  { sky: ['#0E1B3D', '#3B4FB8'], glow: '#FFD166', layers: ['#2B3A8F', '#1C2668', '#101845'] },
  { sky: ['#1A0F3B', '#7A4BE6'], glow: '#FF9FB2', layers: ['#5A36B8', '#3D2585', '#24164F'] },
  { sky: ['#052A33', '#1F8A8A'], glow: '#C7F5E8', layers: ['#16706F', '#0E4F53', '#073137'] },
  { sky: ['#2A0F24', '#C2456B'], glow: '#FFD166', layers: ['#8E2F5C', '#5E1F45', '#33112A'] },
  { sky: ['#0B1530', '#4C8DFF'], glow: '#F4F6FB', layers: ['#3466C7', '#22468F', '#132956'] },
  { sky: ['#1E1408', '#C9783A'], glow: '#FFE3A3', layers: ['#9A5527', '#6B3A1D', '#3A2012'] },
  { sky: ['#0A1F1A', '#2BD99F'], glow: '#F4F6FB', layers: ['#1D9E77', '#126B52', '#093A2D'] },
  { sky: ['#120B2A', '#9B6BFF'], glow: '#8FB8FF', layers: ['#6F4BD1', '#4A3196', '#271A57'] },
];

const KINDS: SceneKind[] = ['peaks', 'orbit', 'waves', 'dunes', 'skyline', 'aurora'];

/** Small deterministic PRNG (mulberry32) so a seed always draws the same scene. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** A smooth hill line across the width at roughly `y`, closed to the bottom edge. */
function hill(w: number, h: number, y: number, amp: number, phase: number, waves: number): string {
  const steps = 8;
  let d = `M0 ${h} L0 ${round(y + Math.sin(phase) * amp)}`;
  for (let i = 1; i <= steps; i++) {
    const x = (w / steps) * i;
    const cx = x - w / steps / 2;
    const cy = y + Math.sin(phase + ((i - 0.5) / steps) * Math.PI * waves) * amp * 1.6;
    const ey = y + Math.sin(phase + (i / steps) * Math.PI * waves) * amp;
    d += ` Q${round(cx)} ${round(cy)} ${round(x)} ${round(ey)}`;
  }
  return `${d} L${w} ${h} Z`;
}

function peaks(w: number, h: number, y: number, rand: () => number, count: number): string {
  let d = `M0 ${h} L0 ${round(y + rand() * h * 0.08)}`;
  for (let i = 0; i < count; i++) {
    const x0 = (w / count) * i;
    const top = y - h * (0.08 + rand() * 0.16);
    d += ` L${round(x0 + w / count / 2)} ${round(top)} L${round(x0 + w / count)} ${round(y + rand() * h * 0.06)}`;
  }
  return `${d} L${w} ${h} Z`;
}

function skyline(w: number, h: number, y: number, rand: () => number): string {
  let d = `M0 ${h}`;
  let x = 0;
  while (x < w) {
    const bw = w * (0.06 + rand() * 0.1);
    const top = y - h * (rand() * 0.22);
    d += ` L${round(x)} ${round(top)} L${round(Math.min(w, x + bw))} ${round(top)}`;
    x += bw;
  }
  return `${d} L${w} ${h} Z`;
}

export interface SceneProps {
  seed: number;
  /** Drawing box (viewBox units). */
  width: number;
  height: number;
  kind?: SceneKind;
  /** Unique per page for gradient ids; derived from the seed by default. */
  idPrefix?: string;
}

/** The elements of one abstract scene, to place inside an `<svg>` of `width` × `height`. */
export function SceneArt({ seed, width: w, height: h, kind, idPrefix }: SceneProps) {
  const rand = random(seed * 7919 + 17);
  const palette = PALETTES[seed % PALETTES.length]!;
  const scene = kind ?? KINDS[(seed * 5 + Math.floor(seed / PALETTES.length)) % KINDS.length]!;
  const id = idPrefix ?? `vc-scene-${seed}-${scene}`;
  const sky = `${id}-sky`;
  const glow = `${id}-glow`;
  const [l1, l2, l3] = palette.layers;
  const sunX = w * (0.25 + rand() * 0.5);
  const sunY = h * (0.22 + rand() * 0.18);
  const sunR = Math.min(w, h) * (0.12 + rand() * 0.08);
  const stars = Array.from({ length: 14 }, () => ({
    x: round(rand() * w),
    y: round(rand() * h * 0.45),
    r: round(0.3 + rand() * 0.7),
    o: round(0.35 + rand() * 0.5),
  }));

  let foreground: ReactNode;
  switch (scene) {
    case 'peaks':
      foreground = (
        <>
          <path d={peaks(w, h, h * 0.62, rand, 3)} fill={l1} />
          <path d={peaks(w, h, h * 0.74, rand, 4)} fill={l2} />
          <path d={hill(w, h, h * 0.88, h * 0.02, rand() * 6, 2)} fill={l3} />
        </>
      );
      break;
    case 'orbit':
      foreground = (
        <>
          <ellipse
            cx={sunX}
            cy={sunY + sunR * 0.4}
            rx={sunR * 2.1}
            ry={sunR * 0.5}
            fill="none"
            stroke={palette.glow}
            strokeOpacity="0.55"
            strokeWidth={Math.max(0.6, sunR * 0.08)}
          />
          <path d={hill(w, h, h * 0.8, h * 0.03, rand() * 6, 1.5)} fill={l2} />
          <path d={hill(w, h, h * 0.9, h * 0.02, rand() * 6, 2.5)} fill={l3} />
        </>
      );
      break;
    case 'waves':
      foreground = (
        <>
          <path d={hill(w, h, h * 0.6, h * 0.025, rand() * 6, 4)} fill={l1} />
          <path d={hill(w, h, h * 0.7, h * 0.03, rand() * 6, 5)} fill={l2} />
          <path d={hill(w, h, h * 0.82, h * 0.035, rand() * 6, 6)} fill={l3} />
        </>
      );
      break;
    case 'dunes':
      foreground = (
        <>
          <path d={hill(w, h, h * 0.62, h * 0.06, rand() * 6, 1.2)} fill={l1} />
          <path d={hill(w, h, h * 0.74, h * 0.05, rand() * 6, 1.6)} fill={l2} />
          <path d={hill(w, h, h * 0.86, h * 0.04, rand() * 6, 2)} fill={l3} />
        </>
      );
      break;
    case 'skyline':
      foreground = (
        <>
          <path d={skyline(w, h, h * 0.7, rand)} fill={l1} />
          <path d={skyline(w, h, h * 0.8, rand)} fill={l2} />
          <path d={hill(w, h, h * 0.92, h * 0.01, 0, 1)} fill={l3} />
        </>
      );
      break;
    case 'aurora':
      foreground = (
        <>
          {[0, 1, 2].map((i) => (
            <path
              key={i}
              d={`M${-w * 0.1} ${round(h * (0.3 + i * 0.08))} C ${round(w * 0.3)} ${round(h * (0.12 + i * 0.1))}, ${round(w * 0.6)} ${round(h * (0.5 + i * 0.05))}, ${round(w * 1.1)} ${round(h * (0.26 + i * 0.1))}`}
              fill="none"
              stroke={i === 1 ? palette.glow : l1}
              strokeOpacity={i === 1 ? 0.5 : 0.7}
              strokeWidth={h * 0.05}
              strokeLinecap="round"
            />
          ))}
          <path d={peaks(w, h, h * 0.8, rand, 5)} fill={l2} />
          <path d={hill(w, h, h * 0.9, h * 0.015, rand() * 6, 3)} fill={l3} />
        </>
      );
      break;
  }

  return (
    <>
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={palette.sky[0]} />
          <stop offset="1" stopColor={palette.sky[1]} />
        </linearGradient>
        <radialGradient id={glow}>
          <stop offset="0" stopColor={palette.glow} stopOpacity="0.55" />
          <stop offset="1" stopColor={palette.glow} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#${sky})`} />
      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o} />
      ))}
      <circle cx={sunX} cy={sunY} r={sunR * 2.4} fill={`url(#${glow})`} />
      {scene !== 'aurora' && <circle cx={sunX} cy={sunY} r={sunR} fill={palette.glow} opacity="0.92" />}
      {foreground}
    </>
  );
}

/** A 2:3 abstract poster tile (hero wall, plan teaser accents). Decorative. */
export function AbstractPoster({ seed, className }: { seed: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 200 300"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      className={cn('block h-full w-full', className)}
    >
      <SceneArt seed={seed} width={200} height={300} />
    </svg>
  );
}

/** A 16:9 abstract backdrop (device screens, billboard-like panels). Decorative. */
export function AbstractBackdrop({
  seed,
  kind,
  className,
}: {
  seed: number;
  kind?: SceneKind;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      className={cn('block h-full w-full', className)}
    >
      <SceneArt seed={seed} width={320} height={180} kind={kind} />
    </svg>
  );
}
