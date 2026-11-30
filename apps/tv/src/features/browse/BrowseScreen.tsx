import { useDebouncedValue, useHome, useSetInMyList, useTitle } from '@viaucloudy/app-core';
import type { Billboard, CatalogType, RowItem } from '@viaucloudy/contracts';
import { useRouter } from 'expo-router';
import { Check, Info, Play, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { TVFocusGuideView } from '../../tv/primitives';
import { Backdrop } from '../../ui/Backdrop';
import { Button } from '../../ui/Button';
import { ProgressBar } from '../../ui/ProgressBar';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState, MessageState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { useToast } from '../../ui/Toast';
import { card, colors, u } from '../../ui/theme';
import { watchHref } from '../player/links';
import { CatalogRow } from './CatalogRow';
import { CONTENT_LEFT, HERO_BUTTONS_TOP, HERO_TOP, HERO_WIDTH, pageScrollOffset, ROW_HEIGHT, ROWS_LEFT, ROWS_TOP } from './layout';
import { TitleLogo, TitleMeta } from './TitleMeta';
import { useMyListToggle } from './useMyListToggle';

type Active = { kind: 'billboard' } | { kind: 'item'; item: RowItem; rowIndex: number };

const useNativeDriver = Platform.OS !== 'web';

/**
 * Home / Shows / Movies: the billboard and the rows of `GET /catalog/home?type=`. The hero at the top follows
 * focus — the billboard with its buttons, then whichever card is focused (its art, details and synopsis) —
 * while the rows scroll underneath so the focused row always sits right below the hero.
 */
export function BrowseScreen({ type }: { type: CatalogType }) {
  const router = useRouter();
  const home = useHome(type);
  const [active, setActive] = useState<Active>({ kind: 'billboard' });
  const scroll = useRef<ScrollViewInstance>(null);
  const rowTops = useRef<number[]>([]);
  const buttonsOpacity = useRef(new Animated.Value(1)).current;

  const billboard = home.data?.billboard ?? null;
  const rows = useMemo(() => (home.data?.rows ?? []).filter((row) => row.items.length > 0), [home.data]);

  useEffect(() => {
    Animated.timing(buttonsOpacity, {
      toValue: active.kind === 'billboard' ? 1 : 0,
      duration: 180,
      useNativeDriver,
    }).start();
  }, [active.kind, buttonsOpacity]);

  const onRowLayout = useCallback((rowIndex: number, y: number) => {
    rowTops.current[rowIndex] = y;
  }, []);

  const onItemFocus = useCallback((item: RowItem, rowIndex: number) => {
    setActive((current) =>
      current.kind === 'item' && current.item.id === item.id && current.rowIndex === rowIndex
        ? current
        : { kind: 'item', item, rowIndex },
    );
    const top = rowTops.current[rowIndex] ?? rowIndex * u(ROW_HEIGHT);
    scroll.current?.scrollTo({ y: pageScrollOffset(top), animated: true });
  }, []);

  const onBillboardFocus = useCallback(() => {
    setActive({ kind: 'billboard' });
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, []);

  const openItem = useCallback(
    (item: RowItem) => {
      // Continue Watching resumes right away; everything else opens the title page.
      if (item.continue) router.push(watchHref({ titleId: item.id, episodeId: item.continue.episodeId }));
      else router.push(`/title/${item.id}`);
    },
    [router],
  );

  const toggleMyList = useMyListToggle();
  const longPressItem = useCallback(
    (item: RowItem) => {
      // Continue Watching cards resume on Select: holding it opens the title page instead.
      if (item.continue) router.push(`/title/${item.id}`);
      else toggleMyList(item);
    },
    [router, toggleMyList],
  );

  if (home.isError && !home.data) {
    return <ErrorState error={home.error} onRetry={() => void home.refetch()} style={styles.offset} />;
  }
  if (home.isLoading) return <BrowseSkeleton />;
  if (!billboard && rows.length === 0) {
    return (
      <MessageState
        title={type === 'shows' ? 'No shows yet' : type === 'movies' ? 'No movies yet' : 'Nothing to watch yet'}
        message="The library is empty or still being scanned. Check back soon."
        style={styles.offset}
      />
    );
  }

  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID={`browse-${type}`}>
        <Backdrop imageKey={active.kind === 'item' ? active.item.images.backdrop : billboard?.images.backdrop} />
        <Hero active={active} billboard={billboard} />

        {billboard ? (
          <Animated.View style={[styles.buttons, { opacity: buttonsOpacity }]}>
            <BillboardActions
              billboard={billboard}
              onFocus={onBillboardFocus}
              // Hidden while browsing the rows: reachable again from the first row only, so Up from a lower
              // row goes to the row above instead of the invisible buttons over the hero.
              reachable={active.kind === 'billboard' || active.rowIndex === 0}
            />
          </Animated.View>
        ) : null}

        <View style={styles.rowsArea}>
          <ScrollView
            ref={scroll}
            showsVerticalScrollIndicator={false}
            scrollEnabled={Platform.OS === 'web' ? false : undefined}
            contentContainerStyle={{ paddingBottom: u(1080 - ROWS_TOP - ROW_HEIGHT) }}
          >
            {rows.map((row, index) => (
              <CatalogRow
                key={row.id}
                row={row}
                rowIndex={index}
                onRowLayout={onRowLayout}
                onItemFocus={onItemFocus}
                onPressItem={openItem}
                onLongPressItem={longPressItem}
              />
            ))}
          </ScrollView>
        </View>
      </View>
    </FocusMemoryScope>
  );
}

function BillboardActions({ billboard, onFocus, reachable }: { billboard: Billboard; onFocus: () => void; reachable: boolean }) {
  const router = useRouter();
  const setInMyList = useSetInMyList();
  const toast = useToast();
  const inMyList = billboard.userState?.inMyList ?? false;
  return (
    // Nothing is above the billboard buttons: Up stays here instead of jumping into the navigation rail.
    <TVFocusGuideView autoFocus trapFocusRight trapFocusUp style={styles.actionsRow}>
      <Button
        label={billboard.playTarget.label}
        icon={Play}
        variant="primary"
        size="lg"
        hasTVPreferredFocus
        focusable={reachable}
        onFocus={onFocus}
        // Only a resume shows how far along it is ("Play" after finishing a title starts over).
        progress={billboard.playTarget.positionMs > 0 ? billboard.userState?.progress : null}
        onPress={() =>
          router.push(
            watchHref({
              titleId: billboard.id,
              episodeId: billboard.playTarget.episodeId,
              positionMs: billboard.playTarget.positionMs,
            }),
          )
        }
        testID="billboard-play"
      />
      <Button label="More info" icon={Info} size="lg" focusable={reachable} onFocus={onFocus} onPress={() => router.push(`/title/${billboard.id}`)} testID="billboard-info" />
      <Button
        label={inMyList ? 'Remove from My List' : 'Add to My List'}
        icon={inMyList ? Check : Plus}
        iconOnly
        size="lg"
        focusable={reachable}
        onFocus={onFocus}
        onPress={() => {
          setInMyList.mutate({ titleId: billboard.id, inMyList: !inMyList }, { onError: () => toast.show('Couldn’t update My List. Try again.') });
          toast.show(inMyList ? 'Removed from My List' : 'Added to My List');
        }}
      />
    </TVFocusGuideView>
  );
}

/** The text half of the hero for the billboard or the focused card (its synopsis comes from the title). */
function Hero({ active, billboard }: { active: Active; billboard: Billboard | null }) {
  const item = active.kind === 'item' ? active.item : null;
  const title = item ?? billboard;
  // Load the focused title's details once focus rests on it (not for every card skimmed past).
  const restingId = useDebouncedValue(item?.id ?? null, 350);
  const detail = useTitle(restingId, { staleTime: 5 * 60_000 });
  if (!title) return null;
  const overview =
    item === null ? billboard?.overview ?? null : detail.data && detail.data.id === item.id ? detail.data.overview : null;
  const tagline = item === null ? billboard?.tagline : null;
  return (
    <View style={styles.hero} pointerEvents="none" accessibilityLiveRegion="polite">
      <TitleLogo title={title.title} logo={title.images.logo} maxHeight={150} />
      <View style={{ marginTop: u(20) }}>
        <TitleMeta title={title} />
      </View>
      {item?.continue ? (
        <View style={styles.continue}>
          <Text variant="body" weight="semibold" numberOfLines={1}>
            {item.continue.episodeLabel ?? 'Continue watching'}
          </Text>
          <ProgressBar value={item.continue.progress} style={{ width: u(260) }} />
        </View>
      ) : null}
      {tagline ? (
        <Text variant="bodyLarge" weight="semibold" numberOfLines={1} style={{ marginTop: u(14) }}>
          {tagline}
        </Text>
      ) : null}
      <Text variant="bodyLarge" tone="muted" numberOfLines={tagline ? 2 : 3} style={{ marginTop: u(8) }}>
        {overview ?? ''}
      </Text>
    </View>
  );
}

function BrowseSkeleton() {
  return (
    <View style={[styles.screen, { paddingTop: u(HERO_TOP), paddingLeft: u(CONTENT_LEFT) }]} accessibilityLabel="Loading">
      <Skeleton style={{ width: u(560), height: u(130), borderRadius: u(12) }} />
      <Skeleton style={{ width: u(480), height: u(34), borderRadius: u(8), marginTop: u(28) }} />
      <Skeleton style={{ width: u(860), height: u(96), borderRadius: u(8), marginTop: u(24) }} />
      <View style={{ flexDirection: 'row', gap: u(24), marginTop: u(52) }}>
        <Skeleton style={{ width: u(260), height: u(84), borderRadius: u(14) }} />
        <Skeleton style={{ width: u(240), height: u(84), borderRadius: u(14) }} />
      </View>
      {[0, 1].map((row) => (
        <View key={row} style={{ marginTop: u(56) }}>
          <Skeleton style={{ width: u(280), height: u(30), borderRadius: u(8) }} />
          <View style={{ flexDirection: 'row', gap: u(card.gap), marginTop: u(28) }}>
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <Skeleton key={index} style={{ width: u(card.landscapeWidth), height: u(card.landscapeHeight), borderRadius: u(12) }} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, overflow: 'hidden' },
  offset: { paddingLeft: u(CONTENT_LEFT) },
  hero: {
    position: 'absolute',
    top: u(HERO_TOP),
    left: u(CONTENT_LEFT),
    width: u(HERO_WIDTH),
  },
  continue: { flexDirection: 'row', alignItems: 'center', gap: u(20), marginTop: u(18) },
  buttons: { position: 'absolute', top: u(HERO_BUTTONS_TOP), left: u(CONTENT_LEFT) },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: u(24) },
  rowsArea: {
    position: 'absolute',
    top: u(ROWS_TOP),
    left: u(ROWS_LEFT),
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
});

