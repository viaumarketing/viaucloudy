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
    adaptiveIconBackground: '#07090F',
  },
  serverUrl: null,
  supportUrl: null,
};

const extra = (Constants.expoConfig?.extra ?? {}) as { brand?: Record<string, unknown> };
const fromBuild = extra.brand ?? {};
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const buildColors = (
  fromBuild.colors && typeof fromBuild.colors === 'object' ? fromBuild.colors : {}
) as Partial<RuntimeBrand['colors']>;

/** The brand this build was made for (app.config.ts → `extra.brand`; "" stands for "none" there). */
export const brand: RuntimeBrand = {
  name: text(fromBuild.name) ?? DEFAULT_BRAND.name,
  colors: { ...DEFAULT_BRAND.colors, ...buildColors },
  serverUrl: text(fromBuild.serverUrl),
  supportUrl: text(fromBuild.supportUrl),
};

export { brandImages };
