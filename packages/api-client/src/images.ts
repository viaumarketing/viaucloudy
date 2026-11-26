import { SERVED_IMAGE_WIDTHS, snapToServedImageWidth, type ServedImageWidth } from '@viaucloudy/contracts';
import { API_PREFIX } from './http';

/** Widths the image endpoint serves (requests are snapped up to the nearest). The server's own list. */
export const IMAGE_WIDTHS = SERVED_IMAGE_WIDTHS;
export type ImageWidth = ServedImageWidth;

export const snapImageWidth = (w: number): ImageWidth => snapToServedImageWidth(w);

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
