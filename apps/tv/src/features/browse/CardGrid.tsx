import type { RowItem } from '@viaucloudy/contracts';
import { memo, useCallback } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItemInfo, type StyleProp, type ViewStyle } from 'react-native';
import { TVFocusGuideView } from '../../tv/primitives';
import { card, u } from '../../ui/theme';
import { TitleCard } from './TitleCard';

/**
 * A grid of title cards (My List, a person's titles, search results). The focus engine moves through it in
 * two dimensions; `onEndReached` loads the next page.
 */
export const CardGrid = memo(function CardGrid({
  items,
  columns,
  cardWidth = card.landscapeWidth,
  onPressItem,
  onLongPressItem,
  onFocusItem,
  onEndReached,
  header,
  contentStyle,
  preferFirst,
  preferredIndex,
  testID,
}: {
  items: RowItem[];
  columns: number;
  cardWidth?: number;
  onPressItem: (item: RowItem) => void;
  /** Hold Select (e.g. add to / remove from My List). */
  onLongPressItem?: (item: RowItem) => void;
  onFocusItem?: (item: RowItem, index: number) => void;
  onEndReached?: () => void;
  header?: React.JSX.Element | null;
  contentStyle?: StyleProp<ViewStyle>;
  /** Give the first card focus when the grid appears. */
  preferFirst?: boolean;
  /** The card that takes focus (instead of the first): e.g. the one that replaced a removed card. */
  preferredIndex?: number;
  testID?: string;
}) {
  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<RowItem>) => (
      <View style={{ width: u(cardWidth), marginRight: index % columns === columns - 1 ? 0 : u(card.gap) }}>
        <TitleCard
          item={item}
          index={index}
          width={cardWidth}
          onPressItem={onPressItem}
          onLongPressItem={onLongPressItem}
          onFocusItem={onFocusItem}
          hasTVPreferredFocus={preferredIndex !== undefined ? index === preferredIndex : preferFirst && index === 0}
          testID={`${testID ?? 'grid'}-card-${index}`}
        />
      </View>
    ),
    [cardWidth, columns, onFocusItem, onLongPressItem, onPressItem, preferFirst, preferredIndex, testID],
  );
  return (
    // Bleeds into the margins so focused (scaled) cards are never clipped, while staying aligned with the header.
    <TVFocusGuideView autoFocus style={styles.bleed}>
      <FlatList
        data={items}
        key={`grid-${columns}`}
        numColumns={columns}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header ?? undefined}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.6}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, contentStyle]}
        columnWrapperStyle={columns > 1 ? { marginBottom: u(36) } : undefined}
        testID={testID}
      />
    </TVFocusGuideView>
  );
});

const BLEED = 28;

const styles = StyleSheet.create({
  bleed: { flex: 1, marginHorizontal: -u(BLEED) },
  content: { paddingVertical: u(28), paddingHorizontal: u(BLEED) },
});
