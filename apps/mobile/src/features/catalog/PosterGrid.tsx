import type { TitleCard } from '@viaucloudy/contracts';
import { StyleSheet, View } from 'react-native';
import { gridCellWidth, useAppLayout } from '../../lib/layout';
import { Skeleton } from '../../ui/Skeleton';
import { PosterCard } from './cards';

/**
 * A wrapping grid of posters for content inside a ScrollView (More like this, a person's titles, search). Long
 * infinite lists (My List) use a FlatList with `gridColumns` instead.
 */
export function PosterGrid({
  items,
  width,
  columns,
  gutter,
}: {
  items: TitleCard[];
  /** Width of the area the grid fills (default: the window). */
  width?: number;
  columns?: number;
  gutter?: number;
}) {
  const layout = useAppLayout();
  const cols = columns ?? layout.gridColumns;
  const pad = gutter ?? layout.gutter;
  const cell = gridCellWidth(width ?? layout.width, cols, pad, layout.gap);
  return (
    <View style={[styles.grid, { paddingHorizontal: pad, gap: layout.gap }]} accessibilityRole="list">
      {items.map((item) => (
        <PosterCard key={item.id} card={item} width={cell} />
      ))}
    </View>
  );
}

export function PosterGridSkeleton({ count = 9, width }: { count?: number; width?: number }) {
  const layout = useAppLayout();
  const cell = gridCellWidth(width ?? layout.width, layout.gridColumns, layout.gutter, layout.gap);
  return (
    <View style={[styles.grid, { paddingHorizontal: layout.gutter, gap: layout.gap }]}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} style={{ width: cell, aspectRatio: 2 / 3 }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
});
