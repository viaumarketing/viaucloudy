import type { TitleCard } from '@viaucloudy/contracts';
import { memo } from 'react';
import { FocusGroup } from '../../focus/Focusable';
import { Card } from './Card';

export const gridCardKey = (prefix: string, titleId: string) => `${prefix}:${titleId}`;

/**
 * A grid of title cards with their names (My List, search results, a person's titles). `onEndReached` fires when
 * focus reaches the last row, to load the next page.
 */
export const CardGrid = memo(function CardGrid({
  items,
  columns,
  cardWidth,
  focusKeyPrefix,
  onPress,
  onLongPress,
  onEndReached,
  testId,
}: {
  items: TitleCard[];
  columns: number;
  cardWidth: number;
  focusKeyPrefix: string;
  onPress: (item: TitleCard) => void;
  onLongPress?: (item: TitleCard) => void;
  onEndReached?: () => void;
  testId?: string;
}) {
  const cardHeight = Math.round((cardWidth * 9) / 16);
  return (
    <FocusGroup
      focusKey={`${focusKeyPrefix}-grid`}
      className="grid"
      style={{ gridTemplateColumns: `repeat(${columns}, ${cardWidth}px)` }}
      role="list"
      testId={testId}
    >
      {items.map((item, index) => (
        <div key={item.id} className="grid-cell" role="listitem">
          <Card
            item={item}
            focusKey={gridCardKey(focusKeyPrefix, item.id)}
            width={cardWidth}
            height={cardHeight}
            onPress={onPress}
            onLongPress={onLongPress}
            onFocused={onEndReached && index >= items.length - columns ? () => onEndReached() : undefined}
            testId={`${focusKeyPrefix}-card-${index}`}
          />
          <div className="grid-item-title t-ellipsis" aria-hidden="true">
            {item.title}
          </div>
        </div>
      ))}
    </FocusGroup>
  );
});
