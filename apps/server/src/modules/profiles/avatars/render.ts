/**
 * Tiny SVG "character kit" for the built-in profile avatars. Every avatar is composed from a body shape, a
 * face (eyes + mouth) and optional extras, on a gradient tile in the ViauCloudy palette
 * (packages/design-tokens). All artwork is original; nothing here depends on user input.
 *
 * Canvas: 128×128, full-bleed square (clients round/clip it themselves).
 */

/** Brand palette (design-tokens) plus a few tints derived from it. */
export const P = {
  sky: '#4C8DFF',
  skyLight: '#8FB8FF',
  skyPale: '#CFE0FF',
  skyDeep: '#3A75E0',
  violet: '#9B6BFF',
  violetLight: '#C3A6FF',
  violetDeep: '#6E45D6',
  gold: '#FFD166',
  goldPale: '#FFE7A8',
  amber: '#FFB547',
  mint: '#2BD99F',
  mintPale: '#A8F0D6',
  rose: '#FF5470',
  roseLight: '#FF9AAE',
  night: '#07090F',
  navy: '#111624',
  slate: '#182033',
  steel: '#2A3550',
  cloud: '#F4F6FB',
  mist: '#C9D2E6',
} as const;

/** Facial-feature ink (design-tokens backgroundAlt). */
const INK = '#0B0E17';

export type BodyShape =
  | 'cloud'
  | 'blob'
  | 'ghost'
  | 'round'
  | 'drop'
  | 'planet'
  | 'moon'
  | 'star'
  | 'sun'
  | 'alien'
  | 'bot'
  | 'tv'
  | 'bear'
  | 'cat'
  | 'bunny'
  | 'frog'
  | 'owl'
  | 'fox';

export type EyeStyle = 'dots' | 'happy' | 'sleepy' | 'wink' | 'big' | 'cyclops' | 'shades' | 'almond' | 'visor' | 'owl';
export type MouthStyle =
  | 'smile'
  | 'wide'
  | 'grin'
  | 'open'
  | 'o'
  | 'flat'
  | 'tongue'
  | 'cat'
  | 'zigzag'
  | 'teeth'
  | 'beak'
  | 'grill'
  | 'none';
export type Extra =
  | 'rain'
  | 'bolt'
  | 'sun-behind'
  | 'rainbow'
  | 'zzz'
  | 'moonlet'
  | 'stars-bg'
  | 'sparkles'
  | 'antennae'
  | 'antenna'
  | 'horns'
  | 'crown'
  | 'sprout'
  | 'halo'
  | 'headphones'
  | 'craters'
  | 'satellite'
  | 'whiskers'
  | 'bow';

export interface AvatarDesign {
  /** Background gradient (top-left → bottom-right). */
  background: readonly [string, string];
  body: BodyShape;
  /** Main body color. */
  color: string;
  /** Secondary color (rings, rays, inner ears, antenna tips ...). */
  accent?: string;
  eyes: EyeStyle;
  mouth: MouthStyle;
  cheeks?: boolean;
  /** Color of glowing eyes (visor / TV screen). */
  glow?: string;
  extras?: readonly Extra[];
}

interface BodyResult {
  svg: string;
  /** Face anchor: horizontal center, eye line, mouth line and half-distance between the eyes. */
  x: number;
  eyeY: number;
  mouthY: number;
  spread: number;
  /** Highest point of the head — anchors hats, horns, antennae. */
  top: number;
}

// ---------------------------------------------------------------------------------------------------------
// Color helpers

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Linear mix of two hex colors (t = 0 → a, t = 1 → b). */
export function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const out = ca.map((v, i) => Math.round(v + (cb[i]! - v) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const shade = (c: string, t = 0.22) => mix(c, P.night, t);
const tint = (c: string, t = 0.55) => mix(c, '#ffffff', t);

const r1 = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------------------------------------------------
// Bodies

function sparkle(x: number, y: number, s: number, fill: string, opacity = 1): string {
  const k = r1(s * 0.22);
  return `<path d="M${x} ${y - s}Q${x + k} ${y - k} ${x + s} ${y}Q${x + k} ${y + k} ${x} ${y + s}Q${x - k} ${y + k} ${x - s} ${y}Q${x - k} ${y - k} ${x} ${y - s}Z" fill="${fill}" opacity="${opacity}"/>`;
}

function starPoints(cx: number, cy: number, outer: number, inner: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${r1(cx + r * Math.cos(a))},${r1(cy + r * Math.sin(a))}`);
  }
  return pts.join(' ');
}

function body(d: AvatarDesign, id: string): BodyResult {
  const c = d.color;
  const accent = d.accent ?? P.gold;
  switch (d.body) {
    case 'cloud':
      return {
        svg:
          `<g fill="${c}"><circle cx="44" cy="74" r="20"/><circle cx="66" cy="60" r="26"/><circle cx="88" cy="74" r="18"/>` +
          `<rect x="24" y="72" width="82" height="26" rx="13"/></g>` +
          `<path d="M26 88h78a11 11 0 0 1-11 10H37a11 11 0 0 1-11-10z" fill="${shade(c, 0.12)}" opacity=".55"/>`,
        x: 64,
        eyeY: 72,
        mouthY: 83,
        spread: 12,
        top: 34,
      };
    case 'blob':
      return {
        svg:
          `<path d="M64 28c24 0 40 16 40 40 0 24-14 38-40 38S24 92 24 68c0-24 16-40 40-40z" fill="${c}"/>` +
          `<ellipse cx="50" cy="46" rx="10" ry="6" fill="#fff" opacity=".22" transform="rotate(-30 50 46)"/>`,
        x: 64,
        eyeY: 63,
        mouthY: 78,
        spread: 13,
        top: 28,
      };
    case 'ghost':
      return {
        svg:
          `<path d="M30 106V62a34 34 0 0 1 68 0v44l-11.3-8-11.4 8-11.3-8-11.3 8-11.4-8z" fill="${c}"/>` +
          `<path d="M30 92v14l11.4-8 11.3 8 11.3-8 11.3 8 11.4-8 11.3 8V92" fill="${shade(c, 0.1)}" opacity=".6"/>`,
        x: 64,
        eyeY: 60,
        mouthY: 74,
        spread: 12,
        top: 28,
      };
    case 'round':
      return {
        svg: `<circle cx="64" cy="70" r="34" fill="${c}"/><circle cx="64" cy="70" r="34" fill="url(#${id}-gloss)"/>`,
        x: 64,
        eyeY: 66,
        mouthY: 80,
        spread: 13,
        top: 36,
      };
    case 'drop':
      return {
        svg:
          `<path d="M64 18C64 18 98 56 98 78a34 34 0 0 1-68 0C30 56 64 18 64 18z" fill="${c}"/>` +
          `<path d="M46 66c2-8 7-16 12-22" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none" opacity=".45"/>`,
        x: 64,
        eyeY: 76,
        mouthY: 89,
        spread: 12,
        top: 18,
      };
    case 'planet':
      return {
        svg:
          `<ellipse cx="64" cy="68" rx="52" ry="12" fill="none" stroke="${accent}" stroke-width="6" transform="rotate(-16 64 68)" opacity=".9"/>` +
          `<circle cx="64" cy="66" r="29" fill="${c}"/>` +
          `<path d="M42 50a29 29 0 0 1 44 0" stroke="${shade(c, 0.15)}" stroke-width="5" fill="none" opacity=".5"/>` +
          `<path d="M12 68a52 12 0 0 0 104 0" fill="none" stroke="${accent}" stroke-width="6" transform="rotate(-16 64 68)"/>`,
        x: 64,
        eyeY: 63,
        mouthY: 76,
        spread: 11,
        top: 37,
      };
    case 'moon':
      return {
        svg:
          `<mask id="${id}-moon"><rect width="128" height="128" fill="#fff"/><circle cx="88" cy="44" r="30" fill="#000"/></mask>` +
          `<circle cx="60" cy="66" r="40" fill="${c}" mask="url(#${id}-moon)"/>` +
          `<g fill="${shade(c, 0.12)}" mask="url(#${id}-moon)"><circle cx="36" cy="54" r="5"/><circle cx="74" cy="94" r="6"/><circle cx="86" cy="80" r="3.5"/></g>`,
        x: 50,
        eyeY: 72,
        mouthY: 85,
        spread: 9,
        top: 26,
      };
    case 'star':
      return {
        svg: `<polygon points="${starPoints(64, 70, 46, 22)}" fill="${c}" stroke="${c}" stroke-width="10" stroke-linejoin="round"/>`,
        x: 64,
        eyeY: 68,
        mouthY: 80,
        spread: 10,
        top: 20,
      };
    case 'sun': {
      let rays = '';
      for (let i = 0; i < 12; i++) rays += `<rect x="60.5" y="12" width="7" height="16" rx="3.5" transform="rotate(${i * 30} 64 66)"/>`;
      return {
        svg: `<g fill="${accent}">${rays}</g><circle cx="64" cy="66" r="30" fill="${c}"/>`,
        x: 64,
        eyeY: 62,
        mouthY: 76,
        spread: 12,
        top: 36,
      };
    }
    case 'alien':
      return {
        svg:
          `<path d="M64 26c24 0 38 16 38 36 0 24-20 44-38 44S26 86 26 62c0-20 14-36 38-36z" fill="${c}"/>` +
          `<ellipse cx="50" cy="40" rx="9" ry="5" fill="#fff" opacity=".25" transform="rotate(-25 50 40)"/>`,
        x: 64,
        eyeY: 64,
        mouthY: 86,
        spread: 14,
        top: 26,
      };
    case 'bot':
      return {
        svg:
          `<rect x="21" y="60" width="11" height="22" rx="4" fill="${shade(c)}"/><rect x="96" y="60" width="11" height="22" rx="4" fill="${shade(c)}"/>` +
          `<rect x="30" y="40" width="68" height="60" rx="16" fill="${c}"/>` +
          `<rect x="30" y="86" width="68" height="14" rx="7" fill="${shade(c, 0.1)}" opacity=".5"/>` +
          `<circle cx="38" cy="48" r="2.5" fill="${shade(c, 0.3)}"/><circle cx="90" cy="48" r="2.5" fill="${shade(c, 0.3)}"/>`,
        x: 64,
        eyeY: 64,
        mouthY: 85,
        spread: 12,
        top: 40,
      };
    case 'tv':
      return {
        svg:
          `<path d="M64 40L48 18M64 40L80 18" stroke="${shade(c, 0.35)}" stroke-width="4" stroke-linecap="round"/>` +
          `<circle cx="48" cy="18" r="4" fill="${accent}"/><circle cx="80" cy="18" r="4" fill="${accent}"/>` +
          `<rect x="40" y="98" width="9" height="12" rx="3" fill="${shade(c, 0.3)}"/><rect x="79" y="98" width="9" height="12" rx="3" fill="${shade(c, 0.3)}"/>` +
          `<rect x="22" y="38" width="84" height="64" rx="16" fill="${c}"/>` +
          `<rect x="31" y="47" width="66" height="46" rx="11" fill="${INK}"/>` +
          `<path d="M37 55h20" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".18"/>`,
        x: 64,
        eyeY: 65,
        mouthY: 78,
        spread: 13,
        top: 38,
      };
    case 'bear': {
      const muzzle = tint(c, 0.6);
      return {
        svg:
          `<circle cx="38" cy="42" r="14" fill="${c}"/><circle cx="90" cy="42" r="14" fill="${c}"/>` +
          `<circle cx="38" cy="42" r="7" fill="${shade(c, 0.18)}"/><circle cx="90" cy="42" r="7" fill="${shade(c, 0.18)}"/>` +
          `<circle cx="64" cy="72" r="35" fill="${c}"/>` +
          `<ellipse cx="64" cy="86" rx="16" ry="12" fill="${muzzle}"/>` +
          `<ellipse cx="64" cy="80" rx="5.5" ry="4" fill="${INK}"/>`,
        x: 64,
        eyeY: 66,
        mouthY: 89,
        spread: 14,
        top: 28,
      };
    }
    case 'cat': {
      const inner = d.accent ?? P.roseLight;
      return {
        svg:
          `<path d="M33 60L35 22L62 42Z" fill="${c}" stroke="${c}" stroke-width="6" stroke-linejoin="round"/>` +
          `<path d="M95 60L93 22L66 42Z" fill="${c}" stroke="${c}" stroke-width="6" stroke-linejoin="round"/>` +
          `<path d="M39 50L40 32L53 42Z" fill="${inner}"/><path d="M89 50L88 32L75 42Z" fill="${inner}"/>` +
          `<circle cx="64" cy="72" r="34" fill="${c}"/>` +
          `<path d="M60 79h8l-4 4z" fill="${P.rose}" stroke="${P.rose}" stroke-width="2" stroke-linejoin="round"/>`,
        x: 64,
        eyeY: 68,
        mouthY: 87,
        spread: 13,
        top: 22,
      };
    }
    case 'bunny': {
      const inner = d.accent ?? P.roseLight;
      return {
        svg:
          `<ellipse cx="49" cy="36" rx="10" ry="26" fill="${c}" transform="rotate(-10 49 36)"/>` +
          `<ellipse cx="79" cy="36" rx="10" ry="26" fill="${c}" transform="rotate(10 79 36)"/>` +
          `<ellipse cx="49" cy="36" rx="4.5" ry="18" fill="${inner}" transform="rotate(-10 49 36)"/>` +
          `<ellipse cx="79" cy="36" rx="4.5" ry="18" fill="${inner}" transform="rotate(10 79 36)"/>` +
          `<circle cx="64" cy="80" r="31" fill="${c}"/>` +
          `<ellipse cx="64" cy="85" rx="3.5" ry="2.6" fill="${P.rose}"/>`,
        x: 64,
        eyeY: 76,
        mouthY: 91,
        spread: 12,
        top: 12,
      };
    }
    case 'frog':
      return {
        svg:
          `<circle cx="42" cy="52" r="16" fill="${c}"/><circle cx="86" cy="52" r="16" fill="${c}"/>` +
          `<ellipse cx="64" cy="80" rx="43" ry="29" fill="${c}"/>` +
          `<ellipse cx="64" cy="96" rx="28" ry="9" fill="${tint(c, 0.45)}" opacity=".6"/>`,
        x: 64,
        eyeY: 51,
        mouthY: 80,
        spread: 22,
        top: 36,
      };
    case 'owl': {
      const belly = tint(c, 0.55);
      return {
        svg:
          `<path d="M30 48L36 24L54 38H74L92 24L98 48V84a34 26 0 0 1-68 0Z" fill="${c}" stroke="${c}" stroke-width="4" stroke-linejoin="round"/>` +
          `<ellipse cx="64" cy="92" rx="21" ry="15" fill="${belly}"/>` +
          `<path d="M54 88l4 4 4-4 4 4 4-4" stroke="${c}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
        x: 64,
        eyeY: 58,
        mouthY: 70,
        spread: 16,
        top: 24,
      };
    }
    case 'fox':
      return {
        svg:
          `<path d="M64 106C46 106 26 88 24 62L26 22L52 42H76L102 22L104 62C102 88 82 106 64 106Z" fill="${c}" stroke="${c}" stroke-width="4" stroke-linejoin="round"/>` +
          `<path d="M32 34L34 50L44 42Z" fill="${shade(c, 0.35)}"/><path d="M96 34L94 50L84 42Z" fill="${shade(c, 0.35)}"/>` +
          `<path d="M64 106C52 106 38 96 32 78C44 80 56 86 64 96C72 86 84 80 96 78C90 96 76 106 64 106Z" fill="${P.cloud}"/>` +
          `<ellipse cx="64" cy="95" rx="5.5" ry="4" fill="${INK}"/>`,
        x: 64,
        eyeY: 66,
        mouthY: 100,
        spread: 15,
        top: 22,
      };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Faces

const stroke = (color = INK, width = 3.5) =>
  `fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;

function eye(style: EyeStyle, x: number, y: number, glow: string, side: -1 | 1): string {
  switch (style) {
    case 'dots':
      return `<circle cx="${x}" cy="${y}" r="5" fill="${INK}"/><circle cx="${x - 1.6}" cy="${y - 1.8}" r="1.6" fill="#fff"/>`;
    case 'happy':
      return `<path d="M${x - 6} ${y + 2}q6-8 12 0" ${stroke(glow)}/>`;
    case 'sleepy':
      return `<path d="M${x - 6} ${y - 1}q6 6 12 0" ${stroke(glow)}/>`;
    case 'wink':
      return side < 0 ? eye('dots', x, y, glow, side) : eye('happy', x, y, glow, side);
    case 'big':
      return (
        `<circle cx="${x}" cy="${y}" r="8.5" fill="#fff"/><circle cx="${x + 1}" cy="${y + 1}" r="4.6" fill="${INK}"/>` +
        `<circle cx="${x - 0.6}" cy="${y - 0.8}" r="1.5" fill="#fff"/>`
      );
    case 'almond':
      return (
        `<ellipse cx="${x}" cy="${y}" rx="6.5" ry="10" fill="${INK}" transform="rotate(${side * -28} ${x} ${y})"/>` +
        `<circle cx="${x - 1.5}" cy="${y - 3}" r="1.8" fill="#fff"/>`
      );
    case 'owl':
      return (
        `<circle cx="${x}" cy="${y}" r="13" fill="${P.gold}"/><circle cx="${x}" cy="${y}" r="9.5" fill="#fff"/>` +
        `<circle cx="${x + 1}" cy="${y + 1}" r="5" fill="${INK}"/><circle cx="${x - 0.5}" cy="${y - 1}" r="1.6" fill="#fff"/>`
      );
    case 'visor':
      return `<rect x="${x - 5.5}" y="${y - 4}" width="11" height="8" rx="4" fill="${glow}"/>`;
    // cyclops / shades are drawn as one piece in face()
    case 'cyclops':
    case 'shades':
      return '';
  }
}

function mouth(style: MouthStyle, x: number, y: number, bodyColor: string): string {
  switch (style) {
    case 'smile':
      return `<path d="M${x - 8} ${y - 2}q8 8 16 0" ${stroke()}/>`;
    case 'wide':
      return `<path d="M${x - 18} ${y - 3}q18 14 36 0" ${stroke(INK, 4)}/>`;
    case 'grin':
      return (
        `<path d="M${x - 10} ${y - 3}h20a10 10 0 0 1-20 0z" fill="${INK}"/>` +
        `<ellipse cx="${x}" cy="${y + 4.2}" rx="5" ry="2.6" fill="${P.rose}"/>`
      );
    case 'teeth':
      return (
        `<path d="M${x - 11} ${y - 3}h22a11 11 0 0 1-22 0z" fill="${INK}"/>` +
        `<path d="M${x - 7} ${y - 3}h4.5v4.5h-4.5zM${x + 2.5} ${y - 3}h4.5v4.5h-4.5z" fill="#fff"/>`
      );
    case 'open':
      return `<ellipse cx="${x}" cy="${y + 1}" rx="5" ry="6" fill="${INK}"/><ellipse cx="${x}" cy="${y + 4}" rx="3" ry="2" fill="${P.rose}"/>`;
    case 'o':
      return `<circle cx="${x}" cy="${y}" r="3.4" fill="${INK}"/>`;
    case 'flat':
      return `<path d="M${x - 7} ${y}h14" ${stroke()}/>`;
    case 'tongue':
      return `<ellipse cx="${x + 3}" cy="${y + 3.5}" rx="3.6" ry="4.2" fill="${P.rose}"/><path d="M${x - 8} ${y - 2}q8 8 16 0" ${stroke()}/>`;
    case 'cat':
      return `<path d="M${x - 8} ${y - 1}q4 5 8 0q4 5 8 0" ${stroke(INK, 3)}/>`;
    case 'zigzag':
      return `<path d="M${x - 10} ${y}l5-3.5 5 3.5 5-3.5 5 3.5" ${stroke(INK, 3)}/>`;
    case 'beak':
      return `<path d="M${x - 6} ${y - 4}h12l-6 9z" fill="${P.amber}" stroke="${P.amber}" stroke-width="2" stroke-linejoin="round"/>`;
    case 'grill':
      return (
        `<rect x="${x - 12}" y="${y - 4}" width="24" height="8" rx="4" fill="${INK}"/>` +
        `<path d="M${x - 4} ${y - 4}v8M${x + 4} ${y - 4}v8" stroke="${bodyColor}" stroke-width="2"/>`
      );
    case 'none':
      return '';
  }
}

function face(d: AvatarDesign, b: BodyResult): string {
  const { x, eyeY, mouthY, spread } = b;
  const glow = d.glow ?? INK;
  let out = '';
  if (d.eyes === 'visor') {
    out += `<rect x="${x - spread - 13}" y="${eyeY - 10}" width="${2 * spread + 26}" height="20" rx="10" fill="${INK}"/>`;
  }
  if (d.eyes === 'cyclops') {
    out +=
      `<circle cx="${x}" cy="${eyeY}" r="13" fill="#fff"/><circle cx="${x + 1}" cy="${eyeY + 1}" r="7.5" fill="${d.accent ?? P.sky}"/>` +
      `<circle cx="${x + 1}" cy="${eyeY + 1}" r="4" fill="${INK}"/><circle cx="${x - 2}" cy="${eyeY - 3}" r="2.2" fill="#fff"/>`;
  } else if (d.eyes === 'shades') {
    out +=
      `<path d="M${x - spread - 9} ${eyeY - 5}h${2 * spread + 18}" ${stroke(INK, 3)}/>` +
      `<rect x="${x - spread - 9}" y="${eyeY - 6}" width="17" height="12" rx="5" fill="${INK}"/>` +
      `<rect x="${x + spread - 8}" y="${eyeY - 6}" width="17" height="12" rx="5" fill="${INK}"/>` +
      `<path d="M${x - spread - 5} ${eyeY - 2}l4-2M${x + spread - 4} ${eyeY - 2}l4-2" ${stroke('#fff', 2)} opacity=".6"/>`;
  } else {
    out += eye(d.eyes, x - spread, eyeY, glow, -1) + eye(d.eyes, x + spread, eyeY, glow, 1);
  }
  if (d.cheeks) {
    out += `<g fill="${P.rose}" opacity=".4"><circle cx="${x - spread - 7}" cy="${mouthY - 2}" r="5"/><circle cx="${x + spread + 7}" cy="${mouthY - 2}" r="5"/></g>`;
  }
  out += mouth(d.mouth, x, mouthY, d.color);
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Extras

/** Extras drawn behind the body. */
const BACK_EXTRAS: ReadonlySet<Extra> = new Set(['rain', 'bolt', 'sun-behind', 'rainbow', 'moonlet', 'stars-bg', 'satellite']);

function extra(e: Extra, d: AvatarDesign, b: BodyResult): string {
  const t = b.top;
  const accent = d.accent ?? P.gold;
  switch (e) {
    case 'rain': {
      const drop = (x: number, y: number) => `<path d="M${x} ${y - 7}c3 4 5 6.5 5 9a5 5 0 0 1-10 0c0-2.5 2-5 5-9z"/>`;
      return `<g fill="${P.skyPale}">${drop(44, 108)}${drop(64, 114)}${drop(84, 108)}</g>`;
    }
    case 'bolt':
      return `<path d="M70 94L56 113h10l-6 14 18-21H68l6-12z" fill="${P.gold}" stroke="${P.gold}" stroke-width="2" stroke-linejoin="round"/>`;
    case 'sun-behind': {
      let rays = '';
      for (let i = 0; i < 8; i++) rays += `<rect x="95" y="6" width="6" height="11" rx="3" transform="rotate(${i * 45} 98 36)"/>`;
      return `<g fill="${P.gold}">${rays}</g><circle cx="98" cy="36" r="17" fill="${P.gold}"/>`;
    }
    case 'rainbow':
      return (
        `<path d="M16 66a48 48 0 0 1 96 0" ${stroke(P.rose, 7)}/>` +
        `<path d="M24 66a40 40 0 0 1 80 0" ${stroke(P.gold, 7)}/>` +
        `<path d="M32 66a32 32 0 0 1 64 0" ${stroke(P.mint, 7)}/>`
      );
    case 'zzz':
      return (
        `<path d="M88 18h9l-9 10h9" ${stroke(P.cloud, 3)}/>` +
        `<path d="M103 8h6l-6 7h6" ${stroke(P.cloud, 2.5)} opacity=".75"/>`
      );
    case 'moonlet':
      return `<path d="M27 12a12 12 0 1 0 12 18a10 10 0 0 1-12-18z" fill="${P.gold}"/>`;
    case 'stars-bg':
      return sparkle(20, 22, 6, P.goldPale, 0.9) + sparkle(108, 18, 4, '#fff', 0.8) + sparkle(112, 100, 5, P.goldPale, 0.7) + sparkle(16, 104, 4, '#fff', 0.6);
    case 'sparkles':
      return sparkle(104, 26, 7, P.goldPale) + sparkle(92, 12, 3.5, '#fff', 0.85) + sparkle(22, 92, 4, '#fff', 0.7);
    case 'satellite':
      return (
        `<path d="M8 96C30 118 104 112 120 70" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 4" opacity=".5"/>` +
        `<circle cx="112" cy="84" r="7" fill="${P.mist}"/><circle cx="110" cy="82" r="2" fill="${shade(P.mist, 0.2)}"/>`
      );
    case 'antennae':
      return (
        `<path d="M54 ${t + 6}L44 ${t - 12}M74 ${t + 6}L84 ${t - 12}" stroke="${d.color}" stroke-width="4" stroke-linecap="round"/>` +
        `<circle cx="44" cy="${t - 13}" r="5" fill="${accent}"/><circle cx="84" cy="${t - 13}" r="5" fill="${accent}"/>`
      );
    case 'antenna':
      return (
        `<path d="M64 ${t + 2}V${t - 14}" stroke="${shade(d.color, 0.3)}" stroke-width="4" stroke-linecap="round"/>` +
        `<circle cx="64" cy="${t - 16}" r="5.5" fill="${accent}"/>`
      );
    case 'horns': {
      const horn = (s: 1 | -1) => {
        const X = (v: number) => (s === 1 ? v : 128 - v);
        return `<path d="M${X(44)} ${t + 12}Q${X(36)} ${t - 2} ${X(40)} ${t - 12}Q${X(50)} ${t} ${X(56)} ${t + 6}Z"/>`;
      };
      return `<g fill="${accent}" stroke="${accent}" stroke-width="2" stroke-linejoin="round">${horn(1)}${horn(-1)}</g>`;
    }
    case 'crown':
      return (
        `<path d="M48 ${t + 4}L45 ${t - 12}L55 ${t - 4}L64 ${t - 16}L73 ${t - 4}L83 ${t - 12}L80 ${t + 4}Z" fill="${P.gold}" stroke="${P.gold}" stroke-width="2" stroke-linejoin="round"/>` +
        `<circle cx="64" cy="${t - 3}" r="2.5" fill="${P.rose}"/>`
      );
    case 'sprout':
      return (
        `<path d="M64 ${t + 2}v-12" stroke="${P.mint}" stroke-width="3.5" stroke-linecap="round"/>` +
        `<path d="M64 ${t - 8}c0-8 10-12 18-10-2 8-10 12-18 10z" fill="${P.mint}"/>` +
        `<path d="M64 ${t - 6}c0-6-7-9-13-8 1 6 7 9 13 8z" fill="${P.mintPale}"/>`
      );
    case 'halo':
      return `<ellipse cx="64" cy="${t - 9}" rx="19" ry="5" ${stroke(P.gold, 4)}/>`;
    case 'headphones':
      return (
        `<path d="M27 ${b.eyeY + 4}a37 37 0 0 1 74 0" ${stroke(P.slate, 6)}/>` +
        `<rect x="19" y="${b.eyeY - 6}" width="13" height="24" rx="6" fill="${accent}"/>` +
        `<rect x="96" y="${b.eyeY - 6}" width="13" height="24" rx="6" fill="${accent}"/>`
      );
    case 'craters':
      return `<g fill="${shade(d.color, 0.14)}" opacity=".7"><circle cx="45" cy="60" r="5"/><circle cx="84" cy="56" r="3.5"/><circle cx="80" cy="84" r="4.5"/></g>`;
    case 'whiskers':
      return (
        `<path d="M${b.x - 18} ${b.mouthY - 8}h-16M${b.x - 18} ${b.mouthY - 3}l-15 4M${b.x + 18} ${b.mouthY - 8}h16M${b.x + 18} ${b.mouthY - 3}l15 4" ` +
        `${stroke(shade(d.color, 0.45), 2)} opacity=".7"/>`
      );
    case 'bow':
      return (
        `<g fill="${P.rose}"><path d="M84 ${t + 8}l-12-8v16z"/><path d="M84 ${t + 8}l12-8v16z"/></g>` +
        `<circle cx="84" cy="${t + 8}" r="4" fill="${shade(P.rose, 0.2)}"/>`
      );
  }
}

/** Render one avatar as a standalone SVG document. `id` must be unique per document (used for defs ids). */
export function renderAvatarSvg(id: string, label: string, d: AvatarDesign): string {
  const b = body(d, id);
  const extras = d.extras ?? [];
  const back = extras.filter((e) => BACK_EXTRAS.has(e)).map((e) => extra(e, d, b)).join('');
  const front = extras.filter((e) => !BACK_EXTRAS.has(e)).map((e) => extra(e, d, b)).join('');
  // Faces sit on top of everything except hats/horns, which overlap the head outline.
  const [bg1, bg2] = d.background;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="${label}">` +
    `<defs>` +
    `<linearGradient id="${id}-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient>` +
    `<radialGradient id="${id}-gloss" cx=".35" cy=".3" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `</defs>` +
    `<rect width="128" height="128" fill="url(#${id}-bg)"/>` +
    `<circle cx="18" cy="6" r="70" fill="#fff" opacity=".06"/>` +
    back +
    b.svg +
    face(d, b) +
    front +
    `</svg>`
  );
}
