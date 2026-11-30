import Constants from 'expo-constants';
import brandImages from '@brand';
import type { RuntimeBrand } from '../../brands/types';

const DEFAULT_BRAND: RuntimeBrand = {
  name: 'ViauCloudy',
  colors: {
    background: '#07090F',
    primary: '#4C8DFF',
    primaryFill: '#2F6BE0',
    secondary: '#9B6BFF',
    focusRing: '#8FB8FF',
  },
  serverUrl: null,
  supportUrl: null,
};

const extra = (Constants.expoConfig?.extra ?? {}) as { brand?: Partial<RuntimeBrand> };

/** A non-empty string or null: manifests may carry `null` as `{}` (the web export does). */
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The brand this build was made for (app.config.ts → `extra.brand`). */
export const brand: RuntimeBrand = {
  name: text(extra.brand?.name) ?? DEFAULT_BRAND.name,
  colors: { ...DEFAULT_BRAND.colors, ...extra.brand?.colors },
  serverUrl: text(extra.brand?.serverUrl),
  supportUrl: text(extra.brand?.supportUrl),
};

export { brandImages };
