import { createHash } from 'node:crypto';
import type { AvatarCategory } from '@viaucloudy/contracts';
import { P, renderAvatarSvg, type AvatarDesign } from './render';

/**
 * The built-in ViauCloudy avatar set: 30 original characters in five categories, rendered to SVG once at
 * start-up and served by GET /profiles/avatars/{key}.svg. Keys are stable (they are stored on profiles);
 * add new avatars at the end and never renumber existing ones.
 */
export interface AvatarDefinition {
  key: string;
  label: string;
  category: AvatarCategory;
  design: AvatarDesign;
}

const BG = {
  brand: [P.sky, P.violet],
  dusk: [P.violet, P.rose],
  sunrise: [P.amber, P.rose],
  lagoon: [P.mint, P.sky],
  night: [P.slate, P.night],
  midnight: [P.violetDeep, P.navy],
  gold: [P.gold, P.amber],
  deep: [P.skyDeep, P.slate],
  lilac: [P.violetLight, P.violet],
  blossom: [P.roseLight, P.violet],
  meadow: [P.mintPale, P.mint],
  ice: [P.skyLight, P.sky],
} as const satisfies Record<string, readonly [string, string]>;

const DEFS: ReadonlyArray<Omit<AvatarDefinition, 'key'>> = [
  // ── Clouds ───────────────────────────────────────────────────────────────
  { label: 'Cheerful cloud', category: 'clouds', design: { background: BG.brand, body: 'cloud', color: P.cloud, eyes: 'dots', mouth: 'smile', cheeks: true } },
  { label: 'Sleepy cloud', category: 'clouds', design: { background: BG.night, body: 'cloud', color: P.mist, eyes: 'sleepy', mouth: 'o', extras: ['zzz', 'moonlet'] } },
  { label: 'Rain cloud', category: 'clouds', design: { background: BG.deep, body: 'cloud', color: P.skyLight, eyes: 'happy', mouth: 'open', extras: ['rain'] } },
  { label: 'Thunder cloud', category: 'clouds', design: { background: BG.dusk, body: 'cloud', color: P.steel, eyes: 'big', mouth: 'zigzag', extras: ['bolt'] } },
  { label: 'Sunny cloud', category: 'clouds', design: { background: BG.ice, body: 'cloud', color: P.cloud, eyes: 'wink', mouth: 'grin', extras: ['sun-behind'] } },
  { label: 'Rainbow cloud', category: 'clouds', design: { background: BG.lilac, body: 'cloud', color: P.cloud, eyes: 'happy', mouth: 'tongue', cheeks: true, extras: ['rainbow'] } },

  // ── Creatures ────────────────────────────────────────────────────────────
  { label: 'Blue blob', category: 'creatures', design: { background: BG.lagoon, body: 'blob', color: P.sky, accent: P.gold, eyes: 'big', mouth: 'grin', extras: ['antennae'] } },
  { label: 'Friendly ghost', category: 'creatures', design: { background: BG.midnight, body: 'ghost', color: P.cloud, eyes: 'dots', mouth: 'o', cheeks: true, extras: ['sparkles'] } },
  { label: 'One-eyed monster', category: 'creatures', design: { background: BG.sunrise, body: 'blob', color: P.violet, accent: P.mint, eyes: 'cyclops', mouth: 'teeth', extras: ['horns'] } },
  { label: 'Raindrop', category: 'creatures', design: { background: BG.brand, body: 'drop', color: P.skyLight, eyes: 'happy', mouth: 'smile', cheeks: true } },
  { label: 'Mint sprout', category: 'creatures', design: { background: BG.deep, body: 'round', color: P.mint, eyes: 'big', mouth: 'teeth', extras: ['sprout'] } },
  { label: 'Rosy puff', category: 'creatures', design: { background: BG.blossom, body: 'blob', color: P.roseLight, eyes: 'wink', mouth: 'tongue', cheeks: true, extras: ['crown'] } },

  // ── Space ────────────────────────────────────────────────────────────────
  { label: 'Ringed planet', category: 'space', design: { background: BG.night, body: 'planet', color: P.amber, accent: P.violetLight, eyes: 'dots', mouth: 'smile', extras: ['stars-bg'] } },
  { label: 'Crescent moon', category: 'space', design: { background: BG.deep, body: 'moon', color: P.gold, eyes: 'sleepy', mouth: 'smile', extras: ['stars-bg'] } },
  { label: 'Shooting star', category: 'space', design: { background: BG.dusk, body: 'star', color: P.gold, eyes: 'happy', mouth: 'grin', extras: ['sparkles'] } },
  { label: 'Cool sun', category: 'space', design: { background: BG.sunrise, body: 'sun', color: P.gold, accent: P.goldPale, eyes: 'shades', mouth: 'smile' } },
  { label: 'Friendly alien', category: 'space', design: { background: BG.midnight, body: 'alien', color: P.mint, accent: P.gold, eyes: 'almond', mouth: 'smile', extras: ['antennae', 'stars-bg'] } },
  { label: 'Little moon', category: 'space', design: { background: BG.brand, body: 'round', color: P.violetLight, eyes: 'dots', mouth: 'o', cheeks: true, extras: ['craters', 'satellite'] } },

  // ── Bots ─────────────────────────────────────────────────────────────────
  { label: 'Visor bot', category: 'bots', design: { background: BG.brand, body: 'bot', color: P.cloud, accent: P.rose, glow: P.skyLight, eyes: 'visor', mouth: 'grill', extras: ['antenna'] } },
  { label: 'Retro TV', category: 'bots', design: { background: BG.lagoon, body: 'tv', color: P.amber, accent: P.rose, glow: P.mint, eyes: 'happy', mouth: 'none' } },
  { label: 'Square bot', category: 'bots', design: { background: BG.gold, body: 'bot', color: P.violet, accent: P.rose, eyes: 'big', mouth: 'flat', extras: ['antenna'] } },
  { label: 'DJ bot', category: 'bots', design: { background: BG.dusk, body: 'bot', color: P.mint, accent: P.violet, eyes: 'dots', mouth: 'smile', extras: ['headphones'] } },
  { label: 'Night-shift bot', category: 'bots', design: { background: BG.night, body: 'bot', color: P.sky, accent: P.gold, glow: P.rose, eyes: 'visor', mouth: 'grill', extras: ['antenna'] } },
  { label: 'Angel bot', category: 'bots', design: { background: BG.ice, body: 'bot', color: P.gold, eyes: 'happy', mouth: 'smile', cheeks: true, extras: ['halo'] } },

  // ── Kids ─────────────────────────────────────────────────────────────────
  { label: 'Bear cub', category: 'kids', design: { background: BG.gold, body: 'bear', color: P.amber, eyes: 'dots', mouth: 'smile', cheeks: true } },
  { label: 'Kitty', category: 'kids', design: { background: BG.lilac, body: 'cat', color: P.cloud, eyes: 'big', mouth: 'cat', extras: ['whiskers', 'bow'] } },
  { label: 'Bunny', category: 'kids', design: { background: BG.meadow, body: 'bunny', color: P.cloud, eyes: 'dots', mouth: 'cat', cheeks: true } },
  { label: 'Froggy', category: 'kids', design: { background: BG.ice, body: 'frog', color: P.mint, eyes: 'big', mouth: 'wide', cheeks: true } },
  { label: 'Night owl', category: 'kids', design: { background: BG.midnight, body: 'owl', color: P.violet, eyes: 'owl', mouth: 'beak' } },
  { label: 'Little fox', category: 'kids', design: { background: BG.brand, body: 'fox', color: P.amber, eyes: 'happy', mouth: 'none', cheeks: true } },
];

export const AVATARS: readonly AvatarDefinition[] = DEFS.map((d, i) => ({ ...d, key: `avatar-${String(i + 1).padStart(2, '0')}` }));

/** Matches the `profiles.avatar` column default. */
export const DEFAULT_AVATAR_KEY = 'avatar-01';

const BY_KEY = new Map(AVATARS.map((a) => [a.key, a]));

export const isAvatarKey = (key: string): boolean => BY_KEY.has(key);

export interface RenderedAvatar {
  svg: string;
  etag: string;
}

let rendered: Map<string, RenderedAvatar> | null = null;

/** Rendered SVG + strong ETag for a key (rendered lazily once per process). */
export function getRenderedAvatar(key: string): RenderedAvatar | null {
  if (!rendered) {
    rendered = new Map();
    for (const a of AVATARS) {
      const svg = renderAvatarSvg(a.key, a.label, a.design);
      rendered.set(a.key, { svg, etag: `"${createHash('sha1').update(svg).digest('base64url')}"` });
    }
  }
  return rendered.get(key) ?? null;
}

/**
 * Pick an avatar for a new profile: the first one in the preferred categories not already used by the
 * account's other profiles (falls back to cycling through the whole set).
 */
export function pickAvatar(used: Iterable<string>, preferKids: boolean): string {
  const taken = new Set(used);
  const preferred = AVATARS.filter((a) => (preferKids ? a.category === 'kids' : a.category !== 'kids'));
  const free = preferred.find((a) => !taken.has(a.key)) ?? AVATARS.find((a) => !taken.has(a.key));
  return free?.key ?? AVATARS[taken.size % AVATARS.length]!.key;
}
