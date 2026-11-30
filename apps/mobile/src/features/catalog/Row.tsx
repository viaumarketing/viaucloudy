import { flattenPages, useRow } from '@viaucloudy/app-core';
import type { Row, RowItem } from '@viaucloudy/contracts';
import { memo, useCallback } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import { useAppLayout } from '../../lib/layout';
import { Skeleton } from '../../ui/Skeleton';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';
import { ContinueCard, PosterCard, Top10Card } from './cards';

/**
 * One horizontal home row. Starts from the items the home page brought (`seed`) and loads further pages of the
 * row (GET /catalog/rows/{id}) when scrolled to the end.
 */
export const CatalogRow = memo(function CatalogRow({ row, from }: { row: Row; from: string }) {
  const layout = useAppLayout();
  const query = useRow(row.hasMore ? row.id : null, { seed: row });
  const items: RowItem[] = row.hasMore ? flattenPages(query.data) : row.items;
  const data = items.length ? items : row.items;

  const kind = row.kind;
  const itemWidth =
    kind === 'continue_watching'
      ? layout.landscapeWidth
      : kind === 'top10'
        ? Math.round(layout.posterWidth * 1.45)
        : layout.posterWidth;

  const renderItem = useCallback(
    ({ item }: { item: RowItem }) => {
      if (kind === 'continue_watching') return <ContinueCard item={item} width={itemWidth} from={from} />;
      if (kind === 'top10' && item.rank) return <Top10Card item={item} width={itemWidth} />;
      return <PosterCard card={item} width={itemWidth} />;
    },
    [kind, itemWidth, from],
  );

  const onEndReached = () => {
    if (row.hasMore && query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
  };

  if (!data.length) return null;
  return (
    <View style={styles.row} accessibilityRole="list" accessibilityLabel={row.title}>
      <Text
        variant="heading"
        style={[styles.title, { paddingHorizontal: layout.gutter }]}
        accessibilityRole="header"
      >
        {row.title}
      </Text>
      <FlatList
        horizontal
        data={data}
        keyExtractor={(item, index) => `${item.id}:${index}`}
        renderItem={renderItem}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: layout.gutter, gap: layout.gap }}
        initialNumToRender={8}
        windowSize={5}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.6}
        ListFooterComponent={
          query.isFetchingNextPage ? (
            <View style={[styles.more, { width: itemWidth / 2 }]}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : undefined
        }
      />
    </View>
  );
});

/** Placeholder rows while the home page loads. */
export function RowSkeleton({ landscape = false }: { landscape?: boolean }) {
  const layout = useAppLayout();
  const width = landscape ? layout.landscapeWidth : layout.posterWidth;
  const count = Math.ceil(landscape ? layout.landscapePerRow : layout.postersPerRow);
  return (
    <View style={styles.row}>
      <Skeleton style={{ width: 160, height: 20, marginHorizontal: layout.gutter, marginBottom: 12 }} />
      <View
        style={{
          flexDirection: 'row',
          gap: layout.gap,
          paddingHorizontal: layout.gutter,
          overflow: 'hidden',
        }}
      >
        {Array.from({ length: count }, (_, i) => (
          <Skeleton key={i} style={{ width, aspectRatio: landscape ? 16 / 9 : 2 / 3 }} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginBottom: 24 },
  title: { marginBottom: 10 },
  more: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
});
