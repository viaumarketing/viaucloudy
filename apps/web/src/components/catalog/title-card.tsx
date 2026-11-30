'use client';

import { useHideFromContinueWatching, usePrefetchTitle } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { CircleX, Ellipsis, Info, Play } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type Ref,
} from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { Artwork } from './artwork';
import { neighbourCardLink } from './card-focus';
import { useFromPath, watchHref } from './links';
import { PreviewCard } from './preview-card';
import { usePreviewState } from './preview-store';
import { CardBadge, ProgressBar, timeLeft } from './title-meta';

export type CardVariant = 'landscape' | 'poster' | 'top10' | 'continue' | 'kids';

/** Hover delay before a card grows into its preview (a pointer passing over a row opens nothing). */
export const PREVIEW_DELAY_MS = 450;

export interface TitleCardProps {
  item: RowItem;
  variant: CardVariant;
  /** `sizes` for the artwork (how wide the card is drawn). */
  sizes: string;
  /** Unique among the page's cards (row id + title id), for the single open preview. */
  previewKey?: string;
  /** Expand into a preview on hover / keyboard focus (mouse & trackpad devices). */
  preview?: boolean;
  /** Which way the preview grows (cards at the edges of a row grow inwards). */
  edge?: 'start' | 'end' | 'center';
  /** Roving tabindex inside a row (only one card per row is in the tab order). */
  tabIndex?: number;
  linkRef?: Ref<HTMLAnchorElement>;
  onLinkFocus?: () => void;
  onLinkKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
  priority?: boolean;
  className?: string;
}

/** Focus that came from the keyboard (`:focus-visible`); a click also focuses the link but opens the title. */
function isKeyboardFocus(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Accessible description of what the card shows beyond its title. */
function cardDescription(item: RowItem): string {
  const parts: string[] = [];
  if (item.rank) parts.push(`Number ${item.rank}`);
  if (item.continue?.episodeLabel) parts.push(item.continue.episodeLabel);
  if (item.continue && item.continue.progress > 0)
    parts.push(`${Math.round(item.continue.progress * 100)}% watched`);
  if (item.badge) parts.push(item.badge);
  return parts.join(', ');
}

/**
 * A title in a row or grid. Landscape (16:9 card art), poster (2:3), Top 10 (outlined numeral + poster),
 * Continue Watching (progress + remove) and the big rounded Kids poster. With a mouse it grows into a preview
 * card after a short hover (or at once on keyboard focus); on touch screens a tap opens the title page.
 */
export function TitleCard({
  item,
  variant,
  sizes,
  previewKey,
  preview = false,
  edge = 'center',
  tabIndex,
  linkRef,
  onLinkFocus,
  onLinkKeyDown,
  priority,
  className,
}: TitleCardProps) {
  const key = previewKey ?? item.id;
  const { open, show, hide } = usePreviewState(key);
  const prefetch = usePrefetchTitle();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const canPreview = preview && variant !== 'kids';

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);

  // Escape closes the preview and gives the focus back to the card link: that focus must not reopen it.
  const keepClosedOnFocus = useRef(false);

  const openNow = useCallback(() => {
    const el = wrapperRef.current?.querySelector<HTMLElement>('[data-card-art]');
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setBox({ width: rect.width, height: rect.height });
    show();
  }, [show]);

  // A card reached with the arrow keys on the next page of a row becomes previewable only once the row has
  // paged (it was off-screen when it got the focus): open its preview then, as for any keyboard-focused card.
  useEffect(() => {
    if (!canPreview || open) return;
    const link = wrapperRef.current?.querySelector<HTMLAnchorElement>('a[data-card-link]');
    if (link && document.activeElement === link && isKeyboardFocus(link)) openNow();
    // Only when the card becomes previewable, not on every open / close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPreview]);

  const onMouseEnter = () => {
    if (!canPreview) return;
    cancel();
    prefetch(item.id);
    timer.current = setTimeout(openNow, PREVIEW_DELAY_MS);
  };
  const onMouseLeave = () => {
    cancel();
    hide();
  };
  const onFocus = (event: FocusEvent<HTMLAnchorElement>) => {
    onLinkFocus?.();
    if (keepClosedOnFocus.current) {
      keepClosedOnFocus.current = false;
      return;
    }
    if (!canPreview) return;
    // Keyboard focus only: a click focuses the link too, and opens the title page.
    if (isKeyboardFocus(event.currentTarget)) openNow();
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!wrapperRef.current?.contains(event.relatedTarget as Node | null)) {
      cancel();
      hide();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      hide();
      const link = wrapperRef.current?.querySelector<HTMLAnchorElement>('a[data-card-link]');
      if (link && document.activeElement !== link) {
        keepClosedOnFocus.current = true;
        link.focus();
        keepClosedOnFocus.current = false;
      }
    }
  };

  const description = cardDescription(item);
  const href = routes.title(item.id);

  return (
    <div
      ref={wrapperRef}
      className={cn('group/tile relative', className)}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <Link
        ref={linkRef}
        href={href}
        data-card-link
        tabIndex={tabIndex}
        onFocus={onFocus}
        onKeyDown={onLinkKeyDown}
        className={cn(
          'group/card focus-ring block outline-offset-4',
          variant === 'kids' ? 'rounded-3xl' : 'rounded-md',
        )}
      >
        <span className="sr-only">
          {item.title}
          {description && `, ${description}`}
        </span>
        <CardArt item={item} variant={variant} sizes={sizes} priority={priority} />
      </Link>
      {variant === 'continue' && <ContinueFooter item={item} menuFocusable={!canPreview} />}
      {canPreview && open && box && <PreviewCard item={item} edge={edge} cardBox={box} onClose={hide} />}
    </div>
  );
}

function CardArt({
  item,
  variant,
  sizes,
  priority,
}: {
  item: RowItem;
  variant: CardVariant;
  sizes: string;
  priority?: boolean;
}) {
  if (variant === 'top10') {
    return (
      <span data-card-art className="relative flex aspect-[1.19] items-end" aria-hidden="true">
        <RankNumeral rank={item.rank ?? 0} className="absolute bottom-0 left-0 h-full w-[56%]" />
        <span className="relative z-[1] ml-auto block aspect-[2/3] w-[56%] overflow-hidden rounded-md shadow-card transition-[filter] duration-200 group-hover/card:brightness-110">
          <Artwork
            imageKey={item.images.poster}
            kind="poster"
            sizes={sizes}
            fallbackText={item.title}
            priority={priority}
            className="size-full"
          />
          {item.badge && (
            <CardBadge className="absolute top-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate max-lg:hidden">
              {item.badge}
            </CardBadge>
          )}
        </span>
      </span>
    );
  }

  if (variant === 'poster' || variant === 'kids') {
    return (
      <span
        data-card-art
        className={cn(
          'relative block aspect-[2/3] overflow-hidden bg-surface transition-[transform,box-shadow] duration-300 ease-brand',
          variant === 'kids'
            ? 'rounded-3xl bg-[#d6e9ff] shadow-[0_14px_30px_-12px_rgb(16_24_58/0.45)] ring-4 ring-white group-hover/card:-translate-y-1 group-hover/card:scale-[1.03] group-focus-visible/card:scale-[1.03]'
            : 'rounded-md group-hover/card:brightness-110',
        )}
        aria-hidden="true"
      >
        <Artwork
          imageKey={item.images.poster}
          kind="poster"
          sizes={sizes}
          fallbackText={item.title}
          priority={priority}
          className={cn('size-full', variant === 'kids' && 'bg-[#d6e9ff]')}
        />
        {variant === 'kids' && item.rank ? (
          // Kids Top 10: a friendly numbered sticker instead of the outlined numerals.
          <span className="absolute top-3 left-3 flex size-10 items-center justify-center rounded-full bg-[#ffd166] font-display text-lg leading-none font-extrabold text-[#10183a] shadow-[0_6px_14px_-6px_rgb(16_24_58/0.6)] ring-2 ring-white">
            {item.rank}
          </span>
        ) : (
          item.badge &&
          !item.continue && (
            <CardBadge
              className={cn(
                'absolute top-2 left-2',
                variant === 'kids' && 'top-3 left-3 rounded-full px-2.5 py-1 text-[0.6875rem]',
              )}
            >
              {item.badge}
            </CardBadge>
          )
        )}
        {item.continue && item.continue.progress > 0 && (
          <span
            className={cn(
              'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pt-8',
              variant === 'kids' ? 'pb-4' : 'pb-2',
            )}
          >
            <ProgressBar
              value={item.continue.progress}
              className={variant === 'kids' ? 'h-1.5' : 'h-[3px]'}
            />
          </span>
        )}
      </span>
    );
  }

  // Landscape card art (thumb carries the title); a plain backdrop gets the title printed over it.
  const art = item.images.thumb ?? item.images.backdrop;
  const printTitle = !item.images.thumb;
  return (
    <span
      data-card-art
      className="relative block aspect-video overflow-hidden rounded-md bg-surface transition-[filter] duration-200 group-hover/card:brightness-110"
      aria-hidden="true"
    >
      <Artwork
        imageKey={art}
        kind="thumb"
        sizes={sizes}
        fallbackText={item.title}
        priority={priority}
        className="size-full"
      />
      {printTitle && art && (
        <span className="absolute inset-0 flex items-end bg-[var(--vc-gradient-card-shade)] p-3">
          <span className="line-clamp-2 font-display text-sm font-bold text-white drop-shadow sm:text-base">
            {item.title}
          </span>
        </span>
      )}
      {item.badge && variant !== 'continue' && (
        <CardBadge className="absolute top-2 left-2">{item.badge}</CardBadge>
      )}
      {variant === 'continue' && item.continue && (
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pt-6 pb-2">
          <ProgressBar value={item.continue.progress} className="h-[3px]" label={undefined} />
        </span>
      )}
    </span>
  );
}

/** Continue Watching: what plays next and a menu with "remove from row" (works without hover). */
function ContinueFooter({ item, menuFocusable }: { item: RowItem; menuFocusable: boolean }) {
  const hideItem = useHideFromContinueWatching();
  const { error } = useToast();
  const router = useRouter();
  const from = useFromPath();
  const footerRef = useRef<HTMLDivElement>(null);
  // Set when "Remove from row" is picked: the menu then hands the focus to a neighbouring card, not to its
  // trigger (which leaves with the card).
  const focusAfterClose = useRef<HTMLElement | null>(null);
  const info = item.continue;
  if (!info) return null;
  const play = watchHref(item.id, { episodeId: info.episodeId, from });
  const left =
    info.progress > 0 && info.durationMs > 0
      ? `${timeLeft(info.positionMs, info.durationMs)} left`
      : 'Up next';
  return (
    <div ref={footerRef} className="mt-2 flex items-start gap-1">
      <div className="min-w-0 flex-1 text-xs leading-snug">
        <p className="truncate font-semibold text-fg">{info.episodeLabel ?? item.title}</p>
        <p className="truncate text-muted">{info.episodeLabel ? `${item.title} · ${left}` : left}</p>
      </div>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          className="focus-ring -mt-0.5 -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white/10 hover:text-fg"
          aria-label={`More options for ${item.title}`}
          // With a mouse the preview card offers the same actions (and keeps a row one tab stop).
          tabIndex={menuFocusable ? undefined : -1}
        >
          <Ellipsis className="size-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-52"
          onCloseAutoFocus={(event) => {
            const next = focusAfterClose.current;
            if (!next) return;
            focusAfterClose.current = null;
            event.preventDefault();
            next.focus();
          }}
        >
          <DropdownMenuItem icon={<Play />} onSelect={() => router.push(play)}>
            {info.progress > 0 ? 'Resume' : 'Play'}
          </DropdownMenuItem>
          <DropdownMenuItem icon={<Info />} onSelect={() => router.push(routes.title(item.id))}>
            {item.type === 'show' ? 'Episodes & info' : 'Details'}
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<CircleX />}
            onSelect={() => {
              focusAfterClose.current = neighbourCardLink(footerRef.current);
              hideItem.mutate(item.id, {
                onError: (err) => error('Could not remove it from the row', describeError(err).message),
              });
            }}
          >
            Remove from row
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Large outlined Top 10 numeral (drawn as SVG so the outline scales with the card). */
export function RankNumeral({ rank, className }: { rank: number; className?: string }) {
  const text = String(rank);
  const wide = text.length > 1;
  return (
    <svg viewBox="0 0 120 150" preserveAspectRatio="xMinYMax meet" className={className} aria-hidden="true">
      <text
        x={wide ? 2 : 14}
        y={146}
        fontSize={wide ? 150 : 172}
        fontWeight={800}
        textLength={wide ? 122 : undefined}
        lengthAdjust={wide ? 'spacingAndGlyphs' : undefined}
        strokeWidth={3.5}
        strokeLinejoin="round"
        style={{
          fontFamily: 'var(--font-display)',
          fill: 'var(--vc-bg)',
          stroke: 'var(--vc-highlight)',
          paintOrder: 'stroke',
          letterSpacing: wide ? -14 : 0,
        }}
      >
        {text}
      </text>
    </svg>
  );
}
