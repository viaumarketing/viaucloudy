import { formatRuntime, useNewAndPopular, useSetInMyList } from '@viaucloudy/app-core';
import type { Row, RowItem } from '@viaucloudy/contracts';
import { router } from 'expo-router';
import { Check, Info, Plus, Sparkles } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { cardLabel, metaLine } from '../../features/catalog/cards';
import { TopBar } from '../../features/catalog/TopBar';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Artwork } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { Skeleton } from '../../ui/Skeleton';
import { EmptyState, ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, fonts } from '../../ui/theme';

/** New & Hot: what arrived, episodes coming this week, Top 10 movies and shows. */
export default function NewAndHotScreen() {
  const layout = useAppLayout();
  const query = useNewAndPopular();
  const rows = useMemo(() => (query.data?.rows ?? []).filter((row) => row.items.length > 0), [query.data]);
  const [selected, setSelected] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const row = rows.find((r) => r.id === selected) ?? rows[0] ?? null;

  useEffect(() => {
    if (selected && !rows.some((r) => r.id === selected)) setSelected(null);
  }, [rows, selected]);

  const columns = layout.width >= 1100 ? 3 : layout.width >= 700 ? 2 : 1;
  const cardWidth = Math.floor((layout.width - layout.gutter * 2 - (columns - 1) * 16) / columns);

  return (
    <View style={styles.screen}>
      <TopBar title="New & Hot" />
      <View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.chips, { paddingHorizontal: layout.gutter }]}
          accessibilityRole="tablist"
        >
          {query.isPending
            ? [0, 1, 2].map((i) => <Skeleton key={i} style={{ width: 110, height: 36, borderRadius: 999 }} />)
            : rows.map((r) => (
                <Chip
                  key={r.id}
                  role="tab"
                  label={r.title}
                  selected={r.id === row?.id}
                  onPress={() => setSelected(r.id)}
                />
              ))}
        </ScrollView>
      </View>
      {query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <View style={{ padding: layout.gutter, gap: 24 }}>
          {[0, 1].map((i) => (
            <View key={i} style={{ gap: 10 }}>
              <Skeleton style={{ width: '100%', aspectRatio: 16 / 9 }} />
              <Skeleton style={{ width: '50%', height: 18 }} />
            </View>
          ))}
        </View>
      ) : !row ? (
        <EmptyState
          icon={Sparkles}
          title="Nothing new yet"
          body="New arrivals and upcoming episodes show up here."
        />
      ) : (
        <FlatList
          key={`cols-${columns}`}
          data={row.items}
          numColumns={columns}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <NewCard item={item} row={row} width={cardWidth} />}
          columnWrapperStyle={columns > 1 ? { gap: 16 } : undefined}
          contentContainerStyle={{ paddingHorizontal: layout.gutter, paddingBottom: 32, gap: 28 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={colors.text}
              onRefresh={() => {
                setRefreshing(true);
                void query.refetch().finally(() => setRefreshing(false));
              }}
            />
          }
        />
      )}
    </View>
  );
}

function NewCard({ item, row, width }: { item: RowItem; row: Row; width: number }) {
  const myList = useSetInMyList();
  const inMyList = item.userState?.inMyList ?? false;
  const meta = metaLine([
    item.year,
    item.contentRating,
    item.type === 'show'
      ? item.seasonCount
        ? `${item.seasonCount} season${item.seasonCount === 1 ? '' : 's'}`
        : null
      : item.runtimeMinutes
        ? formatRuntime(item.runtimeMinutes)
        : null,
  ]);
  return (
    <View style={{ width, gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.kind === 'top10' && item.rank ? `Number ${item.rank}: ` : ''}${cardLabel(item)}`}
        accessibilityHint="Opens the details"
        onPress={() => router.push(routes.title(item.id))}
        style={({ pressed }) => pressed && { opacity: 0.85 }}
      >
        <Artwork
          imageKey={item.images.thumb ?? item.images.backdrop}
          width={width}
          aspectRatio={16 / 9}
          fallbackLabel={item.title}
        />
        {item.rank ? (
          <View style={styles.rankBadge} pointerEvents="none">
            <Text style={styles.rankText}>{item.rank}</Text>
          </View>
        ) : null}
      </Pressable>
      <View style={styles.cardBody}>
        <View style={styles.cardText}>
          {item.badge ? <Badge label={item.badge} tone="highlight" /> : null}
          <Text variant="heading" numberOfLines={2}>
            {item.title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {metaLine([meta, item.genres.slice(0, 2).join(', ')])}
          </Text>
        </View>
      </View>
      <View style={styles.cardActions}>
        <Button
          label="My List"
          size="sm"
          variant="secondary"
          icon={inMyList ? Check : Plus}
          accessibilityLabel={inMyList ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`}
          onPress={() => myList.mutate({ titleId: item.id, inMyList: !inMyList })}
        />
        <Button
          label="Details"
          size="sm"
          variant="secondary"
          icon={Info}
          accessibilityLabel={`Details for ${item.title}`}
          onPress={() => router.push(routes.title(item.id))}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  chips: { gap: 8, paddingVertical: 10 },
  cardBody: { flexDirection: 'row', gap: 12 },
  cardText: { flex: 1, gap: 4 },
  cardActions: { flexDirection: 'row', gap: 8 },
  rankBadge: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    paddingHorizontal: 12,
    paddingVertical: 2,
    backgroundColor: 'rgba(7,9,15,0.75)',
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
  },
  rankText: { fontFamily: fonts.displayHeavy, fontSize: 30, lineHeight: 36, color: colors.highlight },
});
