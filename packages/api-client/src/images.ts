import { API_PREFIX } from './http';

/** Widths the image endpoint serves (requests are snapped up to the nearest). */
export const IMAGE_WIDTHS = [92, 154, 185, 342, 500, 780, 1280, 1920, 3840] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

export const snapImageWidth = (w: number): ImageWidth =>
  IMAGE_WIDTHS.find((s) => s >= w) ?? IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1]!;

/** Build an artwork URL from an image key (null-safe). */
export function imageUrl(
  baseUrl: string,
  key: string | null | undefined,
  width: number,
  format: 'webp' | 'jpeg' = 'webp',
): string | null {
  if (!key) return null;
  return `${baseUrl.replace(/\/+$/, '')}${API_PREFIX}/images/${encodeURIComponent(key)}?w=${snapImageWidth(width)}&format=${format}`;
}
