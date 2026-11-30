'use client';

import { snapImageWidth } from '@viaucloudy/api-client';
import { useApi } from '@viaucloudy/app-core';
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Candidate widths per artwork kind (snapped to the widths the image endpoint serves). */
export const ARTWORK_WIDTHS = {
  thumb: [342, 500, 780, 1280],
  poster: [185, 342, 500, 780],
  backdrop: [780, 1280, 1920, 3840],
  logo: [342, 500, 780, 1280],
  still: [342, 500, 780],
  headshot: [154, 185, 342, 500],
} as const;

export type ArtworkKind = keyof typeof ARTWORK_WIDTHS;

/** `src` + `srcSet` for an image key, or null without a key. */
export function useImageSources() {
  const api = useApi();
  return useCallback(
    (key: string | null | undefined, widths: readonly number[]) => {
      if (!key) return null;
      const unique = [...new Set(widths.map(snapImageWidth))];
      const srcSet = unique.map((w) => `${api.image(key, w)} ${w}w`).join(', ');
      const fallback = unique[Math.min(1, unique.length - 1)] ?? 500;
      return { src: api.image(key, fallback) ?? '', srcSet };
    },
    [api],
  );
}

export interface ArtworkProps {
  imageKey: string | null | undefined;
  kind: ArtworkKind;
  /** `sizes` attribute: how wide the image is drawn (e.g. "20vw"). */
  sizes: string;
  /** Empty for decorative art (the surrounding link names the title). */
  alt?: string;
  /** Shown on a tinted panel when there is no artwork (or it failed to load). */
  fallbackText?: string;
  /** Above the fold (billboard, title hero): load eagerly with high priority. */
  priority?: boolean;
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
  /** `contain` for logos. */
  fit?: 'cover' | 'contain';
  /** Rendered instead when there is no image or it fails to load (e.g. the title as text for a logo). */
  fallback?: ReactNode;
}

/**
 * Lazy, responsive artwork from the image endpoint (srcset of served widths). Fades in once decoded; without art
 * it renders a branded panel with the title so a row never shows a broken image.
 */
export function Artwork({
  imageKey,
  kind,
  sizes,
  alt = '',
  fallbackText,
  priority = false,
  className,
  imgClassName,
  style,
  fit = 'cover',
  fallback,
}: ArtworkProps) {
  const sources = useImageSources()(imageKey, ARTWORK_WIDTHS[kind]);
  const [state, setState] = useState<{
    key: string | null | undefined;
    status: 'loading' | 'loaded' | 'error';
  }>({ key: imageKey, status: 'loading' });
  // A new key starts loading again (cards are reused while rows page).
  const status = state.key === imageKey ? state.status : 'loading';
  const markLoaded = useCallback(() => setState({ key: imageKey, status: 'loaded' }), [imageKey]);
  // Cached images can finish before React attaches onLoad.
  const imgRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth > 0) markLoaded();
    },
    [markLoaded],
  );

  if (!sources || status === 'error') {
    if (fallback !== undefined) return <>{fallback}</>;
    if (kind === 'logo') return null;
    return (
      <div
        className={cn(
          'flex items-end bg-[linear-gradient(135deg,#1f2940_0%,#111624_60%,#182033_100%)] p-[8%]',
          className,
        )}
        style={style}
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
      >
        {fallbackText && (
          <span
            aria-hidden="true"
            className="line-clamp-3 font-display text-[clamp(0.8rem,1.4vw,1.25rem)] leading-tight font-bold text-fg/90"
          >
            {fallbackText}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn('overflow-hidden bg-surface', fit === 'contain' && 'bg-transparent', className)}
      style={style}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- served & resized by the media server */}
      <img
        ref={imgRef}
        src={sources.src}
        srcSet={sources.srcSet}
        sizes={sizes}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        draggable={false}
        onLoad={markLoaded}
        onError={() => setState({ key: imageKey, status: 'error' })}
        className={cn(
          'size-full transition-opacity duration-300 ease-brand',
          fit === 'cover' ? 'object-cover' : 'object-contain object-left-bottom',
          status === 'loaded' ? 'opacity-100' : 'opacity-0',
          imgClassName,
        )}
      />
    </div>
  );
}
