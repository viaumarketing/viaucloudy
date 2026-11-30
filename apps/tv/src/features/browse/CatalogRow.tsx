import { flattenPages, useRow } from '@viaucloudy/app-core';
import type { Row, RowItem } from '@viaucloudy/contracts';
import { memo, useCallback, useMemo, useRef } from 'react';
import { FlatList, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { TVFocusGuideView } from '../../tv/primitives';
import { Text } from '../../ui/Text';
import { card, u } from '../../ui/theme';
import { ROW_GAP, ROW_INSET, ROW_PADDING_Y, ROW_TITLE_HEIGHT, rowItemWidth, rowScrollOffset, type RowLayoutKind } from './layout';
import { TitleCard } from './TitleCard';

export interface CatalogRowProps {
  row: Row;
  rowIndex: number;
  onRowLayout?: (rowIndex: number, y: number) => void;
  onItemFocus: (item: RowItem, rowIndex: number, itemIndex: number) => void;
  onPressItem: (item: RowItem, row: Row) => void;
  onLongPressItem?: (item: RowItem, row: Row) => void;
}

/**
 * One horizontal row. The focused card moves to the row's left edge; the row remembers its last focused card
 * (TVFocusGuideView autoFocus), so coming back up or down lands where the viewer left it. More cards load as
 * focus nears the end (GET /catalog/rows/{id}?cursor).
 */
export const CatalogRow = memo(function CatalogRow({
  row,
  rowIndex,
  onRowLayout,
  onItemFocus,
  onPressItem,
  onLongPressItem,
}: CatalogRowProps) {
  const query = useRow(row.id, { seed: row });
  const items = useMemo(() => {
    const flat = flattenPages(query.data);
    return flat.length ? flat : row.items;
  }, [query.data, row.items]);
  const list = useRef<FlatList<RowItem>>(null);
  const kind: RowLayoutKind = row.kind === 'top10' ? 'top10' : 'standard';
  const itemWidth = rowItemWidth(kind);

  const paging = useRef({ query, count: items.length });
  paging.current = { query, count: items.length };

  const focusItem = useCallback(
    (item: RowItem, index: number) => {
      list.current?.scrollToOffset({ offset: u(rowScrollOffset(index, kind)), animated: true });
      onItemFocus(item, rowIndex, index);
      const { query: page, count } = paging.current;
      if (index >= count - 4 && page.hasNextPage && !page.isFetchingNextPage) void page.fetchNextPage();
    },
    [kind, onItemFocus, rowIndex],
  );

  const press = useCallback((item: RowItem) => onPressItem(item, row), [onPressItem, row]);
  const longPress = useCallback((item: RowItem) => onLongPressItem?.(item, row), [onLongPressItem, row]);

  const onLayout = (event: LayoutChangeEvent) => onRowLayout?.(rowIndex, event.nativeEvent.layout.y);

  return (
    <View style={styles.row} onLayout={onLayout} testID={`row-${row.id}`}>
      <Text variant="title" weight="bold" numberOfLines={1} style={styles.title}>
        {row.title}
      </Text>
      <TVFocusGuideView autoFocus trapFocusRight>
        <FlatList
          ref={list}
          horizontal
          data={items}
          keyExtractor={(item) => item.id}
          showsHorizontalScrollIndicator={false}
          initialNumToRender={7}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews={false}
          contentContainerStyle={styles.content}
          ItemSeparatorComponent={Separator}
          getItemLayout={(_, index) => ({
            length: u(itemWidth + card.gap),
            offset: u(ROW_INSET) + u(itemWidth + card.gap) * index,
            index,
          })}
          renderItem={({ item, index }) => (
            <TitleCard
              item={item}
              index={index}
              rank={kind === 'top10' ? (item.rank ?? index + 1) : undefined}
              onFocusItem={focusItem}
              onPressItem={press}
              onLongPressItem={onLongPressItem ? longPress : undefined}
              testID={`card-${row.id}-${index}`}
            />
          )}
        />
      </TVFocusGuideView>
    </View>
  );
});

function Separator() {
  return <View style={{ width: u(card.gap) }} />;
}

const styles = StyleSheet.create({
  row: { marginBottom: u(ROW_GAP) },
  title: { marginLeft: u(ROW_INSET), height: u(ROW_TITLE_HEIGHT) },
  content: {
    paddingLeft: u(ROW_INSET),
    paddingRight: u(240),
    paddingVertical: u(ROW_PADDING_Y),
  },
});
