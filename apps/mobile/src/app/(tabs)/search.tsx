import { useApi, useSearch } from '@viaucloudy/app-core';
import type { PersonSummary, TitleCard } from '@viaucloudy/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { CirclePlay, SearchX, Search as SearchIcon, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cardLabel, PosterCard } from '../../features/catalog/cards';
import { PosterGridSkeleton } from '../../features/catalog/PosterGrid';
import { scheduledCardLabel } from '../../features/title/comingSoon';
import { gridCellWidth, useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Artwork, imageWidthFor } from '../../ui/Artwork';
import { Chip } from '../../ui/Chip';
import { IconButton } from '../../ui/IconButton';
import { EmptyState, ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, fonts, radii } from '../../ui/theme';

/** Search as you type (typo tolerant, people too). An empty query shows popular titles. */
export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const params = useLocalSearchParams<{ q?: string }>();
  const [query, setQuery] = useState(typeof params.q === 'string' ? params.q : '');
  const search = useSearch(query, { debounceMs: 250, limit: 48 });

  useEffect(() => {
    if (typeof params.q === 'string') setQuery(params.q);
  }, [params.q]);

  const trimmed = query.trim();
  const data = search.data;
  const results = data?.results ?? [];
  const people = trimmed ? (data?.people ?? []) : [];
  const suggestions = trimmed
    ? (data?.suggestions ?? []).filter((s) => s.toLowerCase() !== trimmed.toLowerCase())
    : [];
  const cell = gridCellWidth(layout.width, layout.gridColumns, layout.gutter, layout.gap);
  const popularColumns = layout.width >= 760 ? 2 : 1;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={[styles.searchBar, { marginHorizontal: layout.gutter }]}>
        <SearchIcon size={20} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Titles, people, genres"
          placeholderTextColor={colors.textSubtle}
          accessibilityLabel="Search titles, people and genres"
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="never"
          selectionColor={colors.primary}
          enterKeyHint="search"
          onSubmitEditing={() => Keyboard.dismiss()}
        />
        {query ? <IconButton icon={X} label="Clear search" size={18} onPress={() => setQuery('')} /> : null}
      </View>

      {search.isError && !data ? (
        <ErrorState error={search.error} onRetry={() => void search.refetch()} />
      ) : !data || (!trimmed && (search.debouncedQuery !== '' || search.isPlaceholderData)) ? (
        // Nothing yet, or the field was just cleared and the results still belong to the last query.
        <View style={{ paddingTop: 16 }}>
          <PosterGridSkeleton count={layout.gridColumns * 3} />
        </View>
      ) : !trimmed ? (
        <FlatList
          key={`popular-${popularColumns}`}
          data={results}
          numColumns={popularColumns}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          columnWrapperStyle={
            popularColumns > 1 ? { paddingHorizontal: layout.gutter - 8, gap: 8 } : undefined
          }
          ListHeaderComponent={
            <Text
              variant="heading"
              style={[styles.sectionTitle, { paddingHorizontal: layout.gutter }]}
              accessibilityRole="header"
            >
              Popular right now
            </Text>
          }
          renderItem={({ item }) => (
            <PopularRow
              card={item}
              gutter={popularColumns > 1 ? 8 : layout.gutter}
              half={popularColumns > 1}
            />
          )}
          contentContainerStyle={{ paddingBottom: 24 }}
        />
      ) : results.length === 0 && people.length === 0 && !search.isDebouncing && !search.isFetching ? (
        <EmptyState
          icon={SearchX}
          title={`No results for “${trimmed}”`}
          body="Try a different title, a genre or the name of an actor."
        />
      ) : (
        <FlatList
          key={`grid-${layout.gridColumns}`}
          data={results}
          numColumns={layout.gridColumns}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          columnWrapperStyle={{ gap: layout.gap, paddingHorizontal: layout.gutter }}
          contentContainerStyle={{ gap: layout.gap, paddingBottom: 24 }}
          renderItem={({ item }) => <PosterCard card={item} width={cell} />}
          ListHeaderComponent={
            <View style={{ gap: 12, paddingTop: 4, paddingBottom: 8 }}>
              {suggestions.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, paddingHorizontal: layout.gutter }}
                  keyboardShouldPersistTaps="handled"
                >
                  {suggestions.slice(0, 8).map((s) => (
                    <Chip key={s} label={s} onPress={() => setQuery(s)} />
                  ))}
                </ScrollView>
              ) : null}
              {people.length ? <PeopleRow people={people} gutter={layout.gutter} /> : null}
              {results.length ? (
                <Text
                  variant="heading"
                  style={{ paddingHorizontal: layout.gutter }}
                  accessibilityRole="header"
                >
                  Titles
                </Text>
              ) : null}
            </View>
          }
        />
      )}
    </View>
  );
}

/** A popular title: the row opens the details, the round button plays it (a scheduled one says when it comes). */
function PopularRow({ card, gutter, half }: { card: TitleCard; gutter: number; half: boolean }) {
  const coming = scheduledCardLabel(card);
  return (
    <View style={[styles.popular, { paddingHorizontal: gutter }, half && { maxWidth: '50%' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={cardLabel(card)}
        accessibilityHint="Opens the details"
        onPress={() => router.push(routes.title(card.id))}
        style={({ pressed }) => [styles.popularMain, pressed && { opacity: 0.75 }]}
      >
        <Artwork
          imageKey={card.images.thumb ?? card.images.backdrop}
          width={140}
          aspectRatio={16 / 9}
          fallbackLabel={card.title}
        />
        <Text variant="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>
          {card.title}
        </Text>
      </Pressable>
      {coming ? (
        <Text variant="caption" tone="muted" numberOfLines={2} style={styles.popularComing}>
          {coming}
        </Text>
      ) : (
        <IconButton
          icon={CirclePlay}
          size={30}
          label={`Play ${card.title}`}
          onPress={() => router.push(routes.watch(card.id, { from: routes.search() }))}
        />
      )}
    </View>
  );
}

function PeopleRow({ people, gutter }: { people: PersonSummary[]; gutter: number }) {
  const api = useApi();
  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" style={{ paddingHorizontal: gutter }} accessibilityRole="header">
        People
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 16, paddingHorizontal: gutter }}
      >
        {people.map((person) => {
          const uri = person.profileImage ? api.image(person.profileImage, imageWidthFor(72)) : null;
          return (
            <Pressable
              key={person.id}
              accessibilityRole="button"
              accessibilityLabel={person.name}
              onPress={() => router.push(routes.person(person.id))}
              style={({ pressed }) => [styles.person, pressed && { opacity: 0.7 }]}
            >
              <View style={styles.headshot}>
                {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
              </View>
              <Text variant="caption" align="center" numberOfLines={2}>
                {person.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    marginBottom: 8,
    paddingLeft: 14,
    paddingRight: 2,
    minHeight: 48,
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceElevated,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 16,
    minHeight: 44,
    // (`outlineStyle: 'none'` is valid react-native-web but missing from the React Native style types.)
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as { outlineWidth: number }) : null),
  },
  sectionTitle: { marginTop: 8, marginBottom: 8 },
  popular: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  popularComing: { maxWidth: 96, textAlign: 'right' },
  popularMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14 },
  person: { width: 80, alignItems: 'center', gap: 6 },
  headshot: {
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    backgroundColor: colors.surfaceElevated,
  },
});
