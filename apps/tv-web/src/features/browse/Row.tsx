import { useRow } from '@viaucloudy/app-core';
import type { Row as RowData, RowItem } from '@viaucloudy/contracts';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FocusGroup } from '../../focus/Focusable';
import { Card, CARD_GAP, CARD_H, CARD_W } from './Card';

/** Height of one row block (title + cards + spacing) on the 1080p canvas. */
export const ROW_H = 300;
/** Cards rendered before / after the focused one (the rest of a long row is not in the DOM). */
const WINDOW_BEFORE = 2;
const WINDOW_AFTER = 7;
/** Load the next page when focus gets this close to the end of what is loaded. */
const LOAD_AHEAD = 6;

export const cardKey = (rowId: string, titleId: string) => `card:${rowId}:${titleId}`;
export const rowKey = (rowId: string) => `row:${rowId}`;

/** The cards to render for a focused index (pure, unit tested). */
export function visibleRange(focused: number, count: number): [number, number] {
  const start = Math.max(0, focused - WINDOW_BEFORE);
  const end = Math.min(count, focused + WINDOW_AFTER + 1);
  return [start, end];
}

export interface RowProps {
  row: RowData;
  index: number;
  /** Rows near the focused one render their cards; others only their title (cheap on TV hardware). */
  near: boolean;
  /** Index of the card focused last (row memory across visits). */
  initialIndex: number;
  /** Rows above the focused row fade out under the hero. */
  dimmed: boolean;
  onFocusItem: (rowIndex: number, item: RowItem, itemIndex: number) => void;
  onPress: (item: RowItem, row: RowData) => void;
  onLongPress: (item: RowItem, row: RowData) => void;
}

/**
 * A catalog row: the focused card always sits at the row's left edge (the track slides with a transform), focus
 * comes back to the card focused last, and more cards load as focus nears the end (`GET /catalog/rows/{id}`).
 */
export const Row = memo(function Row({ row, index, near, initialIndex, dimmed, onFocusItem, onPress, onLongPress }: RowProps) {
  const query = useRow(row.id, { seed: row }, { enabled: near && row.hasMore });
  const items = useMemo(() => rowItems(row.items, query.data), [row.items, query.data]);
  const [focused, setFocused] = useState(() => Math.min(initialIndex, Math.max(0, items.length - 1)));

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (near && hasNextPage && !isFetchingNextPage && focused >= items.length - LOAD_AHEAD) void fetchNextPage();
  }, [near, focused, items.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const onCardFocus = useCallback(
    (item: RowItem) => {
      const i = items.findIndex((x) => x.id === item.id);
      if (i >= 0) {
        setFocused(i);
        onFocusItem(index, item, i);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, index, onFocusItem],
  );

  const [start, end] = visibleRange(focused, items.length);
  const preferred = items[Math.min(focused, items.length - 1)];
  return (
    <section
      className={`row-block ${dimmed ? 'is-dimmed' : ''}`}
      style={{ transform: `translateY(${index * ROW_H}px)` }}
      aria-label={row.title}
      data-testid={`row-${row.id}`}
    >
      <h2 className="row-title t-h3">{row.title}</h2>
      {near ? (
        <FocusGroup
          focusKey={rowKey(row.id)}
          className="row-viewport"
          preferredChildFocusKey={preferred ? cardKey(row.id, preferred.id) : undefined}
          boundary={['right']}
        >
          <div className="row-track" style={{ transform: `translateX(${-focused * (CARD_W + CARD_GAP)}px)` }}>
            {items.slice(start, end).map((item, offset) => {
              const i = start + offset;
              return (
                <Card
                  key={item.id}
                  item={item}
                  focusKey={cardKey(row.id, item.id)}
                  onPress={(it) => onPress(it as RowItem, row)}
                  onLongPress={(it) => onLongPress(it as RowItem, row)}
                  onFocused={onCardFocus as (item: unknown) => void}
                  style={{ position: 'absolute', left: i * (CARD_W + CARD_GAP), top: 0, height: CARD_H }}
                  testId={`card-${row.id}-${i}`}
                />
              );
            })}
          </div>
        </FocusGroup>
      ) : (
        <div className="row-viewport" aria-hidden="true" />
      )}
    </section>
  );
});

/**
 * The cards of a row: the first page is always the one the home page just returned (fresh after My List, ratings or
 * watching changed it), later pages come from `GET /catalog/rows/{id}`. The row query is seeded with the home
 * page's row only when its cache entry is created, so its first page can be an older copy (Continue Watching
 * before the last episode watched); it is never shown. Duplicates across pages (an item moved while paging) are
 * dropped: they would break focus keys. Pure (unit tested).
 */
export function rowItems(seedItems: readonly RowItem[], data: { pages: ReadonlyArray<{ items: readonly RowItem[] }> } | undefined): RowItem[] {
  const later = data ? data.pages.slice(1).flatMap((page) => page.items) : [];
  return dedupe([...seedItems, ...later]);
}

function dedupe(items: RowItem[]): RowItem[] {
  const seen = new Set<string>();
  const out: RowItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
