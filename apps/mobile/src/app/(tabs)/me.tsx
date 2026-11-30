import { flattenPages, useMyList, useSession } from '@viaucloudy/app-core';
import { router } from 'expo-router';
import { ArrowLeftRight, ListPlus, Settings } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PosterCard } from '../../features/catalog/cards';
import { PosterGridSkeleton } from '../../features/catalog/PosterGrid';
import { ProfileAvatar } from '../../features/profiles/ProfileAvatar';
import { gridCellWidth, useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { EmptyState, ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

/** The profile tab: who is watching, switch profile, settings & account, and My List. */
export default function MeScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const { profile, isKidsProfile } = useSession();
  const myList = useMyList({ limit: 40 });
  const items = flattenPages(myList.data);
  const [refreshing, setRefreshing] = useState(false);
  const cell = gridCellWidth(layout.width, layout.gridColumns, layout.gutter, layout.gap);

  const header = (
    <View style={{ gap: 20, paddingBottom: 12 }}>
      <View style={[styles.profileRow, { paddingHorizontal: layout.gutter }]}>
        {profile ? <ProfileAvatar profile={profile} size={64} /> : null}
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="title" numberOfLines={1} accessibilityRole="header">
            {profile?.name ?? ''}
          </Text>
          {isKidsProfile ? <Badge label="Kids profile" tone="highlight" /> : null}
        </View>
      </View>
      <View style={[styles.actions, { paddingHorizontal: layout.gutter }]}>
        <Button
          label="Switch profile"
          icon={ArrowLeftRight}
          variant="secondary"
          size="sm"
          onPress={() => router.push(routes.profiles)}
        />
        <Button
          label={isKidsProfile ? 'Settings' : 'Settings & account'}
          icon={Settings}
          variant="secondary"
          size="sm"
          onPress={() => router.push(routes.settings)}
        />
      </View>
      <Text
        variant="title"
        style={{ paddingHorizontal: layout.gutter, marginTop: 8 }}
        accessibilityRole="header"
      >
        My List
      </Text>
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 12 }]}>
      <FlatList
        key={`grid-${layout.gridColumns}`}
        data={items}
        numColumns={layout.gridColumns}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <PosterCard card={item} width={cell} />}
        columnWrapperStyle={{ gap: layout.gap, paddingHorizontal: layout.gutter }}
        contentContainerStyle={{ gap: layout.gap, paddingBottom: 32 }}
        ListHeaderComponent={header}
        ListEmptyComponent={
          myList.isPending ? (
            <PosterGridSkeleton count={layout.gridColumns * 2} />
          ) : myList.isError ? (
            <ErrorState error={myList.error} onRetry={() => void myList.refetch()} />
          ) : (
            <EmptyState
              icon={ListPlus}
              title="Your list is empty"
              body="Add movies and shows with “My List” to find them here quickly."
              style={{ paddingTop: 24 }}
            />
          )
        }
        onEndReached={() => {
          if (myList.hasNextPage && !myList.isFetchingNextPage) void myList.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          myList.isFetchingNextPage ? (
            <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />
          ) : undefined
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.text}
            onRefresh={() => {
              setRefreshing(true);
              void myList.refetch().finally(() => setRefreshing(false));
            }}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
});
