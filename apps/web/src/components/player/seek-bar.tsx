'use client';

import { formatPlaybackTime } from '@viaucloudy/app-core';
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/lib/cn';
import type { BufferedRanges } from './use-media-element';

export interface SeekBarMarker {
  startMs: number;
  endMs: number;
  label: string;
}

export interface SeekBarProps {
  positionMs: number;
  durationMs: number;
  buffered: BufferedRanges;
  /** Intro / credits spans: their edges are drawn as small gaps in the track, like chapters. */
  markers?: SeekBarMarker[];
  onSeek: (positionMs: number) => void;
  /** While dragging: the position under the pointer (null when the drag ended). */
  onScrub?: (positionMs: number | null) => void;
  disabled?: boolean;
  className?: string;
}

const KEY_STEP_MS = 10_000;
const PAGE_STEP_MS = 60_000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Chapter-like gaps where the intro / credits begin and end (not at the very start or end). */
function separators(markers: SeekBarMarker[], durationMs: number): number[] {
  const edges = new Set<number>();
  for (const m of markers) {
    for (const ms of [m.startMs, m.endMs]) if (ms > 1000 && ms < durationMs - 1000) edges.add(Math.round(ms));
  }
  return [...edges].sort((a, b) => a - b);
}
const pct = (value: number, total: number) => (total > 0 ? `${clamp((value / total) * 100, 0, 100)}%` : '0%');

/**
 * Seek bar: played / buffered ranges, intro & credits segments, a time bubble under the pointer, dragging with
 * mouse, pen or finger (seeks on release), and the keyboard (← → 10 s, Page Up / Down 1 min, Home / End).
 */
export function SeekBar({
  positionMs,
  durationMs,
  buffered,
  markers = [],
  onSeek,
  onScrub,
  disabled,
  className,
}: SeekBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const dragging = useRef(false);
  const known = durationMs > 0;
  const shownMs = scrubMs ?? positionMs;

  const msAt = useCallback(
    (clientX: number) => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || !known) return 0;
      return Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * durationMs);
    },
    [durationMs, known],
  );

  const scrubTo = (ms: number | null) => {
    setScrubMs(ms);
    onScrub?.(ms);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || !known || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragging.current = true;
    scrubTo(msAt(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!known) return;
    const ms = msAt(event.clientX);
    if (event.pointerType === 'mouse') setHoverMs(ms);
    if (dragging.current) scrubTo(ms);
  };
  const finish = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (!dragging.current) return;
    dragging.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const target = msAt(event.clientX);
    scrubTo(null);
    if (commit) onSeek(target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !known) return;
    const map: Record<string, number> = {
      ArrowLeft: positionMs - KEY_STEP_MS,
      ArrowDown: positionMs - KEY_STEP_MS,
      ArrowRight: positionMs + KEY_STEP_MS,
      ArrowUp: positionMs + KEY_STEP_MS,
      PageDown: positionMs - PAGE_STEP_MS,
      PageUp: positionMs + PAGE_STEP_MS,
      Home: 0,
      End: durationMs,
    };
    const target = map[event.key];
    if (target === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    onSeek(clamp(target, 0, durationMs));
  };

  const bubbleMs = scrubMs ?? hoverMs;

  return (
    <div
      className={cn('group/seek relative flex h-6 w-full touch-none items-center', className)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
      onPointerLeave={() => setHoverMs(null)}
    >
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Seek"
        aria-disabled={disabled || !known || undefined}
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs / 1000)}
        aria-valuenow={Math.round(shownMs / 1000)}
        aria-valuetext={
          known
            ? `${formatPlaybackTime(shownMs)} of ${formatPlaybackTime(durationMs)}`
            : formatPlaybackTime(shownMs)
        }
        onKeyDown={onKeyDown}
        className={cn(
          'focus-ring relative h-1 w-full cursor-pointer rounded-full bg-white/25 transition-[height] duration-150 group-hover/seek:h-1.5 focus-visible:h-1.5',
          scrubMs !== null && 'h-1.5',
          (disabled || !known) && 'cursor-default',
        )}
      >
        {buffered.map(([start, end]) => (
          <span
            key={`${start}-${end}`}
            aria-hidden="true"
            className="absolute inset-y-0 rounded-full bg-white/35"
            style={{ left: pct(start, durationMs), width: pct(Math.max(0, end - start), durationMs) }}
          />
        ))}
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 rounded-full bg-primary"
          style={{ width: pct(shownMs, durationMs) }}
        />
        {hoverMs !== null && scrubMs === null && (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-full bg-white/20"
            style={{ width: pct(hoverMs, durationMs) }}
          />
        )}
        {known &&
          separators(markers, durationMs).map((ms) => (
            <span
              key={ms}
              aria-hidden="true"
              className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-black/70"
              style={{ left: pct(ms, durationMs) }}
            />
          ))}
        <span
          aria-hidden="true"
          className={cn(
            'absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_4px_rgb(76_141_255_/_0.25)] transition-transform duration-150',
            scrubMs !== null ? 'scale-125' : 'scale-0 group-hover/seek:scale-100 group-focus-within/seek:scale-100',
          )}
          style={{ left: pct(shownMs, durationMs) }}
        />
      </div>
      {bubbleMs !== null && known && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 rounded-md bg-black/85 px-2 py-1 text-xs font-semibold text-white tabular-nums shadow-popover"
          style={{ left: `clamp(1.5rem, ${pct(bubbleMs, durationMs)}, calc(100% - 1.5rem))` }}
        >
          {formatPlaybackTime(bubbleMs)}
        </span>
      )}
    </div>
  );
}
