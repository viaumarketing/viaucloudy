import { memo, useState, type ReactNode } from 'react';
import { FocusGroup } from './Focusable';

/**
 * Index of the first visible item for a focused index: the focused item sits at the left edge, but the row never
 * scrolls past its end (no empty space on the right) and does not scroll at all when everything fits. Pure.
 */
export function rowOffsetIndex(focused: number, count: number, viewportWidth: number, stride: number): number {
  if (stride <= 0) return 0;
  const fits = Math.floor((viewportWidth + (stride - 1)) / stride); // items that (mostly) fit
  const maxStart = Math.max(0, count - Math.max(1, fits - 1));
  return Math.max(0, Math.min(focused, maxStart, count - 1));
}

export interface ScrollRowProps<T> {
  items: readonly T[];
  getKey: (item: T) => string;
  focusKeyPrefix: string;
  itemWidth: number;
  gap?: number;
  height: number;
  viewportWidth?: number;
  /** Index focused when focus first enters the row. */
  initialIndex?: number;
  renderItem: (item: T, index: number, focusKey: string, onFocused: () => void) => ReactNode;
  onFocusIndex?: (index: number) => void;
  className?: string;
  label?: string;
  testId?: string;
}

/** A horizontal list of focusables that slides (transform) to keep the focused one in view, with row memory. */
function ScrollRowInner<T>({
  items,
  getKey,
  focusKeyPrefix,
  itemWidth,
  gap = 24,
  height,
  viewportWidth = 1680,
  initialIndex = 0,
  renderItem,
  onFocusIndex,
  className,
  label,
  testId,
}: ScrollRowProps<T>) {
  const [focused, setFocused] = useState(initialIndex);
  const stride = itemWidth + gap;
  const offset = rowOffsetIndex(focused, items.length, viewportWidth, stride);
  const preferred = items[Math.min(initialIndex, items.length - 1)];
  return (
    <FocusGroup
      focusKey={`${focusKeyPrefix}-row`}
      className={`scroll-row ${className ?? ''}`}
      style={{ height, width: viewportWidth }}
      preferredChildFocusKey={preferred ? `${focusKeyPrefix}:${getKey(preferred)}` : undefined}
      boundary={['right']}
      role="list"
      label={label}
      testId={testId}
    >
      <div className="scroll-row-track" style={{ transform: `translateX(${-offset * stride}px)` }}>
        {items.map((item, index) => (
          <div key={getKey(item)} className="scroll-row-cell" role="listitem" style={{ left: index * stride, width: itemWidth }}>
            {renderItem(item, index, `${focusKeyPrefix}:${getKey(item)}`, () => {
              setFocused(index);
              onFocusIndex?.(index);
            })}
          </div>
        ))}
      </div>
    </FocusGroup>
  );
}

export const ScrollRow = memo(ScrollRowInner) as typeof ScrollRowInner;
