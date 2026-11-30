'use client';

import { useRateTitle, useSetInMyList } from '@viaucloudy/app-core';
import type { TitleRating, TitleUserState } from '@viaucloudy/contracts';
import { Check, Heart, Plus, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Tooltip, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { describeError } from '@/lib/errors';

interface TitleRef {
  id: string;
  title: string;
  userState?: TitleUserState;
}

/** Round icon button used on previews, the billboard and the title hero. */
export function CircleButton({
  label,
  onClick,
  children,
  pressed,
  size = 'md',
  className,
  disabled,
  tooltip = true,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  pressed?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  disabled?: boolean;
  tooltip?: boolean;
}) {
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'focus-ring inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white/45 bg-black/35 text-fg backdrop-blur-sm transition-[border-color,background-color,transform] duration-150 hover:border-white hover:bg-white/10 active:scale-95 disabled:opacity-50',
        size === 'sm' && 'size-8 [&_svg]:size-4',
        size === 'md' && 'size-10 [&_svg]:size-5',
        size === 'lg' && 'size-12 [&_svg]:size-6',
        className,
      )}
    >
      {children}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
}

/** Toggles "My List" (optimistic: every row, grid and page showing the title updates at once). */
export function useMyListToggle(title: TitleRef) {
  const mutation = useSetInMyList();
  const { error } = useToast();
  const inMyList = title.userState?.inMyList ?? false;
  const toggle = () =>
    mutation.mutate(
      { titleId: title.id, inMyList: !inMyList },
      {
        onError: (err) =>
          error(
            inMyList
              ? `Could not remove ${title.title} from My List`
              : `Could not add ${title.title} to My List`,
            describeError(err).message,
          ),
      },
    );
  return { inMyList, toggle };
}

export function MyListButton({
  title,
  variant = 'circle',
  size = 'md',
  className,
}: {
  title: TitleRef;
  /** `circle`: round icon button; `button`: labelled secondary button (title page). */
  variant?: 'circle' | 'button';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const { inMyList, toggle } = useMyListToggle(title);
  const label = inMyList ? 'Remove from My List' : 'Add to My List';
  const icon = inMyList ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />;
  if (variant === 'button') {
    return (
      <Button
        variant="secondary"
        size={size === 'lg' ? 'lg' : 'md'}
        onClick={toggle}
        aria-label={label}
        leftIcon={icon}
        className={className}
      >
        {inMyList ? 'In My List' : 'My List'}
      </Button>
    );
  }
  return (
    <CircleButton label={label} onClick={toggle} size={size} className={className}>
      {icon}
    </CircleButton>
  );
}

const RATINGS: Array<{ value: TitleRating; label: string; short: string; icon: ReactNode }> = [
  { value: 'down', label: 'Not for me', short: 'Not for me', icon: <ThumbsDown aria-hidden="true" /> },
  { value: 'up', label: 'I like this', short: 'Like', icon: <ThumbsUp aria-hidden="true" /> },
  { value: 'love', label: 'Love this!', short: 'Love it', icon: <Heart aria-hidden="true" /> },
];

const ratingIcon = (rating: TitleRating | null | undefined, filled: boolean) => {
  const cls = filled ? 'fill-current' : undefined;
  if (rating === 'down') return <ThumbsDown aria-hidden="true" className={cls} />;
  if (rating === 'love') return <Heart aria-hidden="true" className={cls} />;
  return <ThumbsUp aria-hidden="true" className={cls} />;
};

function useRating(title: TitleRef) {
  const mutation = useRateTitle();
  const { error } = useToast();
  const current = title.userState?.rating ?? null;
  const rate = (value: TitleRating) =>
    mutation.mutate(
      { titleId: title.id, rating: current === value ? null : value },
      { onError: (err) => error('Could not save your rating', describeError(err).message) },
    );
  return { current, rate };
}

/**
 * Thumbs down / up / love. `compact` (previews): one round button that opens the three choices on hover, or on
 * click / Enter for keyboard users; picking the current rating again clears it.
 */
export function RatingControl({
  title,
  variant = 'compact',
  size = 'md',
  className,
}: {
  title: TitleRef;
  variant?: 'compact' | 'full';
  size?: 'sm' | 'md';
  className?: string;
}) {
  const { current, rate } = useRating(title);
  const [open, setOpen] = useState(false);
  const groupId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  const openedByKeyboard = useRef(false);

  useEffect(() => {
    if (open && openedByKeyboard.current) firstChoice.current?.focus();
  }, [open]);

  if (variant === 'full') {
    return (
      <div
        role="group"
        aria-label={`Rate ${title.title}`}
        className={cn('flex items-center gap-1.5', className)}
      >
        {RATINGS.map((r) => (
          <Tooltip key={r.value} content={current === r.value ? `${r.label} (click to clear)` : r.label}>
            <button
              type="button"
              aria-label={r.label}
              aria-pressed={current === r.value}
              onClick={() => rate(r.value)}
              className={cn(
                'focus-ring inline-flex size-11 items-center justify-center rounded-full border-2 transition-colors [&_svg]:size-5',
                current === r.value
                  ? 'border-white bg-white text-bg [&_svg]:fill-current'
                  : 'border-white/45 bg-black/30 text-fg hover:border-white hover:bg-white/10',
              )}
            >
              {r.icon}
            </button>
          </Tooltip>
        ))}
      </div>
    );
  }

  const label = current
    ? `Your rating: ${RATINGS.find((r) => r.value === current)?.label}. Change rating`
    : 'Rate this title';
  return (
    <div
      ref={wrapperRef}
      className={cn('relative', className)}
      onMouseEnter={() => {
        openedByKeyboard.current = false;
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
      onBlur={(e) => {
        if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          // The first button in the wrapper is the trigger.
          wrapperRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
        }
      }}
    >
      <CircleButton
        label={label}
        size={size}
        tooltip={false}
        onClick={() => {
          // The choices cover the trigger while open, so a click always opens them (hover may already have).
          openedByKeyboard.current = true;
          setOpen(true);
        }}
        className={cn(current && 'border-white')}
      >
        {ratingIcon(current, current !== null)}
      </CircleButton>
      {open && (
        <div
          id={groupId}
          role="group"
          aria-label={`Rate ${title.title}`}
          className="absolute top-1/2 left-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-0.5 rounded-full bg-surface-hover p-1 shadow-popover ring-1 ring-white/15 animate-pop-in"
        >
          {RATINGS.map((r, i) => (
            <Tooltip key={r.value} content={r.label}>
              <button
                ref={i === 0 ? firstChoice : undefined}
                type="button"
                aria-label={r.label}
                aria-pressed={current === r.value}
                onClick={() => {
                  rate(r.value);
                  setOpen(false);
                }}
                className={cn(
                  'focus-ring inline-flex items-center justify-center rounded-full text-fg transition-[background-color,transform] hover:scale-110 hover:bg-white/12',
                  size === 'sm' ? 'size-8 [&_svg]:size-4' : 'size-9 [&_svg]:size-5',
                  current === r.value && 'bg-white/15 [&_svg]:fill-current',
                )}
              >
                {r.icon}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
}
