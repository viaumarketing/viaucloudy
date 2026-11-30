import { useHome, useSession } from '@viaucloudy/app-core';
import type { CatalogType, Row } from '@viaucloudy/contracts';
import { router } from 'expo-router';
import { Clapperboard, Search } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Animated, RefreshControl, StyleSheet, View } from 'react-native';
import { Billboard, BillboardSkeleton } from '../../features/catalog/Billboard';
import { CatalogRow, RowSkeleton } from '../../features/catalog/Row';
import { TopBar } from '../../features/catalog/TopBar';
import { routes } from '../../lib/routes';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { EmptyState, ErrorState } from '../../ui/States';
import { colors } from '../../ui/theme';

const FILTERS: Array<{ type: CatalogType; label: string }> = [
  { type: 'shows', label: 'Shows' },
  { type: 'movies', label: 'Movies' },
];

/** Home: billboard + rows (Continue Watching, Top 10, My List, new arrivals, genres …), filterable by type. */
export default function HomeScreen() {
  const { isKidsProfile } = useSession();
  const [typeFilter, setTypeFilter] = useState<CatalogType>('all');
  // Kids profiles have no Shows / Movies filter: a filter picked on another profile must not stick to Kids Home
  // (the tab stays mounted while the profile changes).
  const type: CatalogType = isKidsProfile ? 'all' : typeFilter;
  const home = useHome(type);
  const scrollY = useRef(new Animated.Value(0)).current;
  const [refreshing, setRefreshing] = useState(false);
  const from = routes.home;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await home.refetch();
    } finally {
      setRefreshing(false);
    }
  }, [home]);

  const renderRow = useCallback(({ item }: { item: Row }) => <CatalogRow row={item} from={from} />, [from]);

  const header = home.data?.billboard ? (
    <Billboard billboard={home.data.billboard} from={from} />
  ) : home.isPending ? (
    <BillboardSkeleton />
  ) : (
    <View style={{ height: 140 }} />
  );

  return (
    <View style={styles.screen}>
      <TopBar scrollY={scrollY} overlay>
        {isKidsProfile
          ? null
          : FILTERS.map((filter) => (
              <Chip
                key={filter.type}
                label={filter.label}
                selected={type === filter.type}
                onPress={() => setTypeFilter((current) => (current === filter.type ? 'all' : filter.type))}
                accessibilityHint={
                  type === filter.type ? 'Shows everything again' : `Shows only ${filter.label.toLowerCase()}`
                }
              />
            ))}
      </TopBar>
      {home.isError && !home.data ? (
        <ErrorState error={home.error} onRetry={() => void home.refetch()} />
      ) : (
        <Animated.FlatList
          data={home.data?.rows ?? []}
          keyExtractor={(row) => row.id}
          renderItem={renderRow}
          ListHeaderComponent={header}
          ListEmptyComponent={
            home.isPending ? (
              <View>
                <RowSkeleton landscape />
                <RowSkeleton />
                <RowSkeleton />
              </View>
            ) : (
              <EmptyState
                icon={Clapperboard}
                title="Nothing to watch here yet"
                body={
                  type === 'all'
                    ? 'New titles appear here as soon as they are added to the server.'
                    : `There are no ${type} on this profile yet.`
                }
                action={
                  <Button
                    label="Search"
                    icon={Search}
                    variant="secondary"
                    onPress={() => router.push(routes.search())}
                  />
                }
              />
            )
          }
          contentContainerStyle={styles.content}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
            useNativeDriver: false,
          })}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={colors.text}
            />
          }
          initialNumToRender={4}
          windowSize={7}
          removeClippedSubviews={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 32 },
});
