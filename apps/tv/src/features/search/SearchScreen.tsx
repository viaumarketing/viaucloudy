import { useSearch } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { useIsFocused, useRouter } from 'expo-router';
import { Search as SearchIcon, SearchX } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Focusable } from '../../tv/Focusable';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { TVFocusGuideView } from '../../tv/primitives';
import { Artwork } from '../../ui/Artwork';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState, MessageState, Spinner } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, u } from '../../ui/theme';
import { CardGrid } from '../browse/CardGrid';
import { CONTENT_LEFT } from '../browse/layout';
import { useMyListToggle } from '../browse/useMyListToggle';
import { KEYBOARD_WIDTH, OnScreenKeyboard } from '../keyboard/OnScreenKeyboard';

const RESULT_WIDTH = 280;
const COLUMNS = 3;

/**
 * Search with the remote: the on-screen keyboard on the left, results on the right as you type (GET /search,
 * debounced). With nothing typed it shows what is popular; suggestions complete the query in one press.
 */
export function SearchScreen() {
  const router = useRouter();
  // A title page opened from the results covers this screen: typing there must not edit the query underneath.
  const isFocused = useIsFocused();
  const [query, setQuery] = useState('');
  const search = useSearch(query, { debounceMs: 300, limit: 30 });
  const data = search.data;
  const trimmed = query.trim();
  const open = useCallback((item: RowItem) => router.push(`/title/${item.id}`), [router]);
  const toggleMyList = useMyListToggle();

  const heading = !search.debouncedQuery ? 'Popular right now' : `Results for “${search.debouncedQuery}”`;
  const results = (data?.results ?? []) as RowItem[];
  const people = data?.people ?? [];
  const suggestions = (data?.suggestions ?? []).filter((s) => s.toLowerCase() !== trimmed.toLowerCase()).slice(0, 4);

  let resultsBody: React.ReactNode;
  if (search.isError && !data) resultsBody = <ErrorState error={search.error} onRetry={() => void search.refetch()} focusAction={false} />;
  else if (!data)
    resultsBody = (
      <View style={styles.skeletonGrid}>
        {Array.from({ length: 9 }, (_, index) => (
          <Skeleton key={index} style={{ width: u(RESULT_WIDTH), height: u((RESULT_WIDTH * 9) / 16), borderRadius: u(12) }} />
        ))}
      </View>
    );
  else if (results.length === 0 && people.length === 0)
    resultsBody = (
      <MessageState
        icon={SearchX}
        title={`No matches for “${search.debouncedQuery}”`}
        message="Try another title, a person’s name or a genre."
        style={{ justifyContent: 'flex-start', paddingTop: u(120) }}
      />
    );
  else
    resultsBody = (
      <CardGrid
        items={results}
        columns={COLUMNS}
        cardWidth={RESULT_WIDTH}
        onPressItem={open}
        onLongPressItem={toggleMyList}
        testID="search-results"
        header={people.length ? <PeopleStrip people={people} /> : null}
      />
    );

  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID="search-screen">
        <View style={styles.left}>
          <View style={styles.queryBox} accessibilityRole="search" accessibilityLabel={`Search: ${query || 'empty'}`}>
            <Icon icon={SearchIcon} size={36} color={colors.textMuted} />
            <Text variant="heading" weight="semibold" numberOfLines={1} tone={query ? 'default' : 'subtle'} style={{ flex: 1 }} testID="search-query">
              {query || 'Titles, people, genres'}
            </Text>
            {search.isDebouncing || (search.isFetching && trimmed) ? <Spinner size="small" /> : null}
          </View>
          <View style={{ marginTop: u(28) }}>
            <OnScreenKeyboard
              mode="search"
              value={query}
              onChange={setQuery}
              maxLength={200}
              acceptTyping={isFocused}
              autoFocus
              testID="search-keyboard"
            />
          </View>
          {suggestions.length ? (
            <TVFocusGuideView autoFocus style={styles.suggestions}>
              {suggestions.map((suggestion) => (
                <Focusable
                  key={suggestion}
                  onPress={() => setQuery(suggestion)}
                  focusScale={1.04}
                  radius={u(10)}
                  accessibilityLabel={`Search for ${suggestion}`}
                  contentStyle={({ focused }) => [styles.suggestion, { backgroundColor: focused ? colors.text : 'transparent' }]}
                >
                  {({ focused }) => (
                    <Text variant="body" tone={focused ? 'onLight' : 'muted'} numberOfLines={1}>
                      {suggestion}
                    </Text>
                  )}
                </Focusable>
              ))}
            </TVFocusGuideView>
          ) : null}
        </View>

        <View style={styles.right}>
          <Text variant="title" weight="bold" tone="muted" numberOfLines={1} style={{ marginBottom: u(8) }}>
            {heading}
          </Text>
          {resultsBody}
        </View>
      </View>
    </FocusMemoryScope>
  );
}

function PeopleStrip({ people }: { people: Array<{ id: string; name: string; profileImage: string | null }> }) {
  const router = useRouter();
  return (
    <TVFocusGuideView autoFocus trapFocusRight>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
        {people.slice(0, 8).map((person) => (
          <Focusable
            key={person.id}
            onPress={() => router.push(`/person/${person.id}`)}
            focusScale={1.06}
            radius={u(999)}
            accessibilityLabel={person.name}
            contentStyle={({ focused }) => [styles.personChip, { backgroundColor: focused ? colors.text : colors.surface }]}
          >
            {({ focused }) => (
              <>
                <View style={styles.personPhoto}>
                  {person.profileImage ? (
                    <Artwork imageKey={person.profileImage} width={92} style={StyleSheet.absoluteFill} />
                  ) : (
                    <Avatar name={person.name} size={56} radius={28} />
                  )}
                </View>
                <Text variant="label" tone={focused ? 'onLight' : 'default'} numberOfLines={1}>
                  {person.name}
                </Text>
              </>
            )}
          </Focusable>
        ))}
      </ScrollView>
    </TVFocusGuideView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'row', paddingLeft: u(CONTENT_LEFT), paddingTop: u(72), backgroundColor: colors.background, gap: u(56) },
  left: { width: u(KEYBOARD_WIDTH) },
  queryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(18),
    height: u(88),
    paddingHorizontal: u(24),
    borderRadius: u(16),
    backgroundColor: colors.surface,
    borderBottomWidth: u(4),
    borderBottomColor: colors.primary,
  },
  suggestions: { marginTop: u(28), gap: u(6) },
  suggestion: { paddingHorizontal: u(18), paddingVertical: u(10), borderRadius: u(10) },
  right: { flex: 1, paddingRight: u(72) },
  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: u(24), paddingTop: u(24) },
  people: { gap: u(16), paddingVertical: u(16), paddingRight: u(48) },
  personChip: { flexDirection: 'row', alignItems: 'center', gap: u(14), paddingLeft: u(8), paddingRight: u(24), height: u(72), borderRadius: u(999) },
  personPhoto: { width: u(56), height: u(56), borderRadius: u(28), overflow: 'hidden', backgroundColor: colors.surfaceElevated },
});
