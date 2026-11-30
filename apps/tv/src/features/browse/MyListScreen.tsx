import { flattenPages, useMyList } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { useRouter } from 'expo-router';
import { Bookmark, House } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState, MessageState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { card, colors, u } from '../../ui/theme';
import { CardGrid } from './CardGrid';
import { CONTENT_LEFT } from './layout';
import { useMyListToggle } from './useMyListToggle';

const COLUMNS = 5;

/** My List (GET /my-list): what the profile saved, newest first. */
export function MyListScreen() {
  const router = useRouter();
  const list = useMyList({ limit: 40 });
  const items = useMemo(() => flattenPages(list.data) as RowItem[], [list.data]);
  const open = useCallback((item: RowItem) => router.push(`/title/${item.id}`), [router]);
  const toggle = useMyListToggle();
  // Holding Select removes a title from the list: focus then goes to the card that takes its place.
  const [refocusIndex, setRefocusIndex] = useState<number | null>(null);
  const toggleMyList = useCallback(
    (item: RowItem) => {
      setRefocusIndex(Math.max(0, items.findIndex((entry) => entry.id === item.id)));
      toggle(item);
    },
    [items, toggle],
  );
  const more = useCallback(() => {
    if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
  }, [list]);

  let body: React.ReactNode;
  if (list.isError && items.length === 0) body = <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  else if (list.isLoading)
    body = (
      <View style={styles.skeletons}>
        {Array.from({ length: 10 }, (_, index) => (
          <Skeleton key={index} style={{ width: u(card.landscapeWidth), height: u(card.landscapeHeight), borderRadius: u(12) }} />
        ))}
      </View>
    );
  else if (items.length === 0)
    body = (
      <MessageState
        icon={Bookmark}
        title="Your list is empty"
        message="Add movies and shows from their pages, or hold Select on any title, to find them here later."
        actionLabel="Browse Home"
        actionIcon={House}
        onAction={() => router.replace('/home')}
        focusAction
      />
    );
  else
    body = (
      <CardGrid
        items={items}
        columns={COLUMNS}
        onPressItem={open}
        onLongPressItem={toggleMyList}
        onEndReached={more}
        preferredIndex={refocusIndex === null ? 0 : Math.min(refocusIndex, items.length - 1)}
        testID="my-list"
      />
    );

  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID="my-list-screen">
        <Text variant="display" accessibilityRole="header">
          My List
        </Text>
        <View style={{ flex: 1, marginTop: u(24) }}>{body}</View>
      </View>
    </FocusMemoryScope>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingLeft: u(CONTENT_LEFT), paddingTop: u(72), paddingRight: u(72), backgroundColor: colors.background },
  skeletons: { flexDirection: 'row', flexWrap: 'wrap', gap: u(card.gap), paddingTop: u(24) },
});
