import { QUALITY_ORDER, qualityAtMost, type Quality } from '@viaucloudy/contracts';

/** Device-level settings of this app (the profile's own settings, such as autoplay, live on the server). */
export interface AppSettings {
  /** Highest stream quality on mobile data. */
  cellularQuality: CellularQuality;
}

export type CellularQuality = 'saver' | '720p' | '1080p' | 'max';

export const DEFAULT_SETTINGS: AppSettings = { cellularQuality: '720p' };

export const CELLULAR_QUALITY_OPTIONS: ReadonlyArray<{
  value: CellularQuality;
  label: string;
  description: string;
}> = [
  { value: 'saver', label: 'Save data', description: 'Up to 480p. Uses the least data.' },
  { value: '720p', label: 'Standard', description: 'Up to 720p. A good balance of picture and data.' },
  { value: '1080p', label: 'High', description: 'Up to 1080p. Sharper picture, uses more data.' },
  {
    value: 'max',
    label: 'Best available',
    description: 'The best quality your plan allows. Uses the most data.',
  },
];

/** Bitrate ceiling sent with "Save data", so even a 480p transcode stays light. */
export const SAVER_MAX_BITRATE_KBPS = 1600;

export function parseSettings(value: unknown): AppSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<AppSettings>;
  const cellularQuality = CELLULAR_QUALITY_OPTIONS.some((o) => o.value === raw.cellularQuality)
    ? (raw.cellularQuality as CellularQuality)
    : DEFAULT_SETTINGS.cellularQuality;
  return { cellularQuality };
}

export interface StreamLimits {
  /** Viewer quality cap for POST /playback/start (never above the plan's). Undefined = the plan's cap. */
  maxQuality?: Quality;
  maxBitrateKbps?: number;
}

/**
 * What this device asks the server for: on mobile data the cellular setting applies, on Wi-Fi / Ethernet (or
 * when the connection type is unknown) only the plan's cap does. A manual pick in the player's quality menu
 * (`manual`) wins over both, still capped by the plan.
 */
export function streamLimits(options: {
  settings: AppSettings;
  onCellular: boolean;
  planMax: Quality | null;
  manual?: Quality | null;
}): StreamLimits {
  const { settings, onCellular, planMax, manual } = options;
  const cap = (q: Quality) => (planMax ? qualityAtMost(q, planMax) : q);
  if (manual) return { maxQuality: cap(manual) };
  if (!onCellular) return {};
  switch (settings.cellularQuality) {
    case 'saver':
      return { maxQuality: cap('480p'), maxBitrateKbps: SAVER_MAX_BITRATE_KBPS };
    case '720p':
      return { maxQuality: cap('720p') };
    case '1080p':
      return { maxQuality: cap('1080p') };
    case 'max':
      return {};
  }
}

/** Qualities offered in the player menu: the title's available ones, best first, never above the plan. */
export function selectableQualities(available: readonly Quality[], planMax: Quality | null): Quality[] {
  const max = planMax ? QUALITY_ORDER.indexOf(planMax) : QUALITY_ORDER.length - 1;
  return [...new Set(available)]
    .filter((q) => QUALITY_ORDER.indexOf(q) <= max)
    .sort((a, b) => QUALITY_ORDER.indexOf(b) - QUALITY_ORDER.indexOf(a));
}
