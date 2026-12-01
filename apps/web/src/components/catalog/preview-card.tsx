'use client';

import { useHideFromContinueWatching, useTitle } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { ChevronDown, Play, X } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import { Tooltip, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { CircleButton, MyListButton, RatingControl } from './actions';
import { Artwork } from './artwork';
import { neighbourCardLink } from './card-focus';
import styles from './catalog.module.css';
import { useFromPath, watchHref } from './links';
import {
  CardBadge,
  DotList,
  lengthLabel,
  MaturityBadge,
  ProgressBar,
  ComingSoonLabel,
  QualityBadge,
  timeLeft,
  titleComingSoonLabel,
} from './title-meta';

/** How much larger than the card the preview is. */
export const PREVIEW_SCALE = 1.5;

export interface PreviewCardProps {
  item: RowItem;
  edge: 'start' | 'end' | 'center';
  /** Size of the card art it grows out of. */
  cardBox: { width: number; height: number };
  onClose: () => void;
}

/**
 * The expanded card shown over a hovered / focused card: backdrop with the title logo, play, My List, rating
 * and more-info buttons, maturity, length, quality (from the prefetched details), genres and progress.
 */
export function PreviewCard({ item, edge, cardBox, onClose }: PreviewCardProps) {
  const detail = useTitle(item.id, { staleTime: 60_000 });
  const hideItem = useHideFromContinueWatching();
  const { error } = useToast();
  const from = useFromPath();
  const rootRef = useRef<HTMLDivElement>(null);
  const width = Math.max(cardBox.width * PREVIEW_SCALE, 280);
  const imageHeight = (width * 9) / 16;
  const top = (cardBox.height - imageHeight) / 2;
  const left = edge === 'start' ? 0 : edge === 'end' ? cardBox.width - width : (cardBox.width - width) / 2;
  const origin = edge === 'start' ? 'left center' : edge === 'end' ? 'right center' : 'center center';

  const info = item.continue;
  const play = watchHref(item.id, { episodeId: info?.episodeId ?? null, from });
  const userState = detail.data?.userState ?? item.userState;
  const title = { id: item.id, title: item.title, userState };
  const hasLogo = Boolean(item.images.logo && item.images.backdrop);
  const genres = (detail.data?.genres ?? item.genres).slice(0, 3);
  const progress = info?.progress ?? userState?.progress ?? 0;
  const playLabel = info && info.progress > 0 ? 'Resume' : 'Play';
  // Scheduled title: no Play before the release date (the details, once loaded, also know a show with nothing
  // playable yet).
  const comingSoon = detail.data
    ? titleComingSoonLabel(detail.data, detail.data.playTarget)
    : titleComingSoonLabel(item);

  return (
    <div
      ref={rootRef}
      data-preview-open
      role="group"
      aria-label={`${item.title} preview`}
      className={cn(
        'absolute z-30 overflow-hidden rounded-lg bg-surface-elevated text-left shadow-[0_24px_60px_-12px_rgb(0_0_0/0.85)] ring-1 ring-white/10',
        // The card link it covers keeps the keyboard focus: show the focus ring around the preview instead.
        'group-has-[[data-card-link]:focus-visible]/tile:outline-2 group-has-[[data-card-link]:focus-visible]/tile:outline-offset-2 group-has-[[data-card-link]:focus-visible]/tile:outline-focus group-has-[[data-card-link]:focus-visible]/tile:outline-solid',
        styles.previewIn,
      )}
      style={{ width, top, left, transformOrigin: origin }}
    >
      <Link
        href={routes.title(item.id)}
        tabIndex={-1}
        aria-hidden="true"
        className="relative block aspect-video"
      >
        <Artwork
          imageKey={hasLogo ? item.images.backdrop : (item.images.thumb ?? item.images.backdrop)}
          kind={hasLogo ? 'backdrop' : 'thumb'}
          sizes={`${Math.round(width)}px`}
          fallbackText={item.title}
          priority
          className="size-full"
        />
        {hasLogo && (
          <>
            <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
            <Artwork
              imageKey={item.images.logo}
              kind="logo"
              fit="contain"
              sizes={`${Math.round(width * 0.55)}px`}
              priority
              className="absolute bottom-3 left-3 h-[28%] w-[55%]"
            />
          </>
        )}
        {item.badge && <CardBadge className="absolute top-2.5 left-2.5">{item.badge}</CardBadge>}
      </Link>

      <div className="grid gap-2.5 p-3.5">
        <div className="flex items-center gap-2">
          {comingSoon ? (
            <ComingSoonLabel size="sm">{comingSoon}</ComingSoonLabel>
          ) : (
            <Tooltip content={playLabel}>
              <Link
                href={play}
                aria-label={`${playLabel} ${item.title}`}
                className="focus-ring inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-bg transition-[background-color,transform] hover:bg-white/85 active:scale-95"
              >
                <Play className="size-5 fill-current" aria-hidden="true" />
              </Link>
            </Tooltip>
          )}
          <MyListButton title={title} />
          <RatingControl title={title} />
          {info && (
            <CircleButton
              label="Remove from Continue Watching"
              onClick={() => {
                // The card leaves the row: keep the focus on the card that takes its place.
                const next = neighbourCardLink(rootRef.current);
                onClose();
                next?.focus();
                hideItem.mutate(item.id, {
                  onError: (err) => error('Could not remove it from the row', describeError(err).message),
                });
              }}
            >
              <X aria-hidden="true" />
            </CircleButton>
          )}
          <Tooltip content={item.type === 'show' ? 'Episodes & info' : 'More info'}>
            <Link
              href={routes.title(item.id)}
              aria-label={`More info about ${item.title}`}
              className="focus-ring ml-auto inline-flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-white/45 bg-black/35 text-fg transition-colors hover:border-white hover:bg-white/10"
            >
              <ChevronDown className="size-5" aria-hidden="true" />
            </Link>
          </Tooltip>
        </div>

        <p className="truncate font-display text-sm font-bold text-fg">{item.title}</p>

        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          <MaturityBadge level={item.maturityLevel} rating={item.contentRating} />
          <span>{lengthLabel(item)}</span>
          {item.year && <span>{item.year}</span>}
          {detail.data && <QualityBadge qualities={detail.data.availableQualities} />}
        </div>

        {info && (
          <div className="grid gap-1.5">
            <ProgressBar value={info.progress} />
            <p className="truncate text-xs text-muted">
              {info.episodeLabel ? `${info.episodeLabel} · ` : ''}
              {info.progress > 0 && info.durationMs > 0
                ? `${timeLeft(info.positionMs, info.durationMs)} left`
                : 'Up next'}
            </p>
          </div>
        )}
        {!info && progress > 0 && <ProgressBar value={progress} />}

        {genres.length > 0 && <DotList items={genres} className="text-xs text-fg/90" />}
      </div>
    </div>
  );
}
