import { colors } from '@viaucloudy/design-tokens';
import type { DemoCollection, DemoMovie, DemoPerson, DemoShow, Palette } from '../catalog/types';
import { seedOf } from '../util';
import { DemoArtworkStore } from './store';
import { backdropSvg, headshotSvg, logoSvg, posterSvg, stillSvg, thumbSvg, type ArtSubject } from './svg';

export { DemoArtworkStore } from './store';

export interface TitleArt {
  poster: string;
  backdrop: string;
  thumb: string;
  logo: string;
  /** Season number → poster key (shows). */
  seasonPosters: Map<number, string>;
  /** `${season}x${episode}` → still key (shows, incl. announced episodes). */
  stills: Map<string, string>;
}

const subject = (t: DemoMovie | DemoShow): ArtSubject => ({ title: t.title, palette: t.palette, motif: t.motif, seed: seedOf(t.slug) });

/** Poster, backdrop, titled thumb, transparent logo, season posters and episode stills of one title. */
export async function renderTitleArt(store: DemoArtworkStore, t: DemoMovie | DemoShow): Promise<TitleArt> {
  const s = subject(t);
  const [poster, backdrop, thumb, logo] = await Promise.all([
    store.put(posterSvg(s), 'jpeg'),
    store.put(backdropSvg(s), 'jpeg'),
    store.put(thumbSvg(s), 'jpeg'),
    store.put(logoSvg(s).svg, 'png'),
  ]);
  const seasonPosters = new Map<number, string>();
  const stills = new Map<string, string>();
  if ('seasons' in t) {
    const jobs: Array<Promise<void>> = [];
    for (const season of t.seasons) {
      jobs.push(store.put(posterSvg({ ...s, seed: s.seed + season.number }, `Season ${season.number}`), 'jpeg').then((k) => void seasonPosters.set(season.number, k)));
      season.episodes.forEach((_, i) => {
        const ref = `${season.number}x${i + 1}`;
        jobs.push(store.put(stillSvg(s, season.number * 100 + i + 1), 'jpeg').then((k) => void stills.set(ref, k)));
      });
    }
    if (t.upcoming) {
      const ref = `${t.upcoming.season}x${t.upcoming.episode}`;
      jobs.push(store.put(stillSvg(s, t.upcoming.season * 100 + t.upcoming.episode), 'jpeg').then((k) => void stills.set(ref, k)));
    }
    await Promise.all(jobs);
  }
  return { poster, backdrop, thumb, logo, seasonPosters, stills };
}

/** Brand palettes for portraits (picked per person). */
const PORTRAIT_PALETTES: Palette[] = [
  { base: colors.backgroundAlt, from: colors.primary, to: colors.secondary, accent: colors.focusRing },
  { base: colors.backgroundAlt, from: colors.secondary, to: colors.danger, accent: colors.highlight },
  { base: colors.background, from: colors.success, to: colors.primary, accent: colors.text },
  { base: colors.surface, from: colors.warning, to: colors.danger, accent: colors.highlight },
  { base: colors.background, from: colors.primaryHover, to: colors.success, accent: colors.text },
];

export function renderPersonArt(store: DemoArtworkStore, person: DemoPerson): Promise<string> {
  const seed = seedOf(`person:${person.key}`);
  return store.put(headshotSvg(PORTRAIT_PALETTES[seed % PORTRAIT_PALETTES.length]!, seed), 'jpeg');
}

export async function renderCollectionArt(store: DemoArtworkStore, c: DemoCollection): Promise<{ poster: string; backdrop: string }> {
  const s: ArtSubject = {
    title: c.name,
    palette: { base: colors.background, from: colors.primary, to: colors.secondary, accent: colors.highlight },
    motif: 'stars',
    seed: seedOf(`collection:${c.name}`),
  };
  const [poster, backdrop] = await Promise.all([store.put(posterSvg(s), 'jpeg'), store.put(thumbSvg(s, 1920, 1080), 'jpeg')]);
  return { poster, backdrop };
}
