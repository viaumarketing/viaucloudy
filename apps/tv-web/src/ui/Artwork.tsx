import { useApi } from '@viaucloudy/app-core';
import { memo, useState, type CSSProperties } from 'react';

export interface ArtworkProps {
  /** Image key (`ImageSet.thumb` …) or null. */
  imageKey: string | null | undefined;
  /** Requested width in px; snapped up to a width the server serves (92 … 3840). */
  width: number;
  /** Shown on the placeholder when there is no artwork (or it fails to load). */
  fallbackLabel?: string;
  className?: string;
  style?: CSSProperties;
  /** Decorative (the surrounding control has the accessible name). Default true. */
  decorative?: boolean;
  alt?: string;
  fit?: 'cover' | 'contain';
}

/**
 * Server artwork at the size it is shown (the image endpoint's widths, WebP — every supported TV decodes it), faded
 * in once decoded so cards never flash half-drawn images. A titled placeholder stands in when there is none.
 */
export const Artwork = memo(function Artwork({
  imageKey,
  width,
  fallbackLabel,
  className,
  style,
  decorative = true,
  alt,
  fit = 'cover',
}: ArtworkProps) {
  const api = useApi();
  const src = api.image(imageKey, width);
  const [state, setState] = useState<{ src: string | null; status: 'loading' | 'loaded' | 'failed' }>({
    src,
    status: 'loading',
  });
  const status = state.src === src ? state.status : 'loading';
  if (state.src !== src) setState({ src, status: 'loading' });
  const failed = !src || status === 'failed';
  return (
    <div className={`artwork ${className ?? ''}`} style={style}>
      {failed ? (
        <div className="artwork-fallback" aria-hidden={decorative || undefined}>
          {fallbackLabel ? <span>{fallbackLabel}</span> : null}
        </div>
      ) : (
        <img
          src={src}
          alt={decorative ? '' : (alt ?? fallbackLabel ?? '')}
          aria-hidden={decorative || undefined}
          draggable={false}
          decoding="async"
          className={status === 'loaded' ? 'is-loaded' : undefined}
          style={fit === 'contain' ? { objectFit: 'contain' } : undefined}
          onLoad={() => setState({ src, status: 'loaded' })}
          onError={() => setState({ src, status: 'failed' })}
        />
      )}
    </div>
  );
});
