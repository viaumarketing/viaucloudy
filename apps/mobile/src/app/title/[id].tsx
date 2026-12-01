import {
  formatMaturity,
  formatRuntime,
  formatTitleYears,
  useApi,
  useSimilar,
  useTitle,
} from '@viaucloudy/app-core';
import type { CreditPerson, TitleDetail } from '@viaucloudy/contracts';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { CalendarClock, ChevronLeft, Play, RotateCcw } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { metaLine, qualityLabel } from '../../features/catalog/cards';
import { PosterGrid, PosterGridSkeleton } from '../../features/catalog/PosterGrid';
import { TitleActions } from '../../features/catalog/TitleActions';
import { newSeasonLabel, titlePlayState } from '../../features/title/comingSoon';
import { Episodes } from '../../features/title/Episodes';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Artwork, imageWidthFor } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { IconButton } from '../../ui/IconButton';
import { ProgressBar } from '../../ui/ProgressBar';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, fonts, heroFade, radii } from '../../ui/theme';

/**
 * Title details: hero, Play / Resume, My List and ratings, overview and credits, seasons and episodes, More
 * like this. Phones scroll one column; wide screens (tablets in landscape) split into two panes.
 */
export default function TitleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const titleId = typeof id === 'string' ? id : '';
  const layout = useAppLayout();
  const insets = useSafeAreaInsets();
  const title = useTitle(titleId);
  const data = title.data;
  const from = routes.title(titleId);

  const leftWidth = layout.twoPane ? Math.min(Math.round(layout.width * 0.46), 620) : layout.width;
  const rightWidth = layout.twoPane ? layout.width - leftWidth : layout.width;

  // A bar fades in behind the back button once the hero has scrolled away.
  const scrollY = useRef(new Animated.Value(0)).current;
  const barOpacity = scrollY.interpolate({
    inputRange: [80, 180],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const onScroll = Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
    useNativeDriver: false,
  });
  const back = (
    <View style={[styles.topBar, { height: insets.top + 52, width: leftWidth }]} pointerEvents="box-none">
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.topBarFill, { opacity: barOpacity }]}
        pointerEvents="none"
      />
      <View style={[styles.back, { top: insets.top + 4, left: layout.gutter - 8 }]}>
        <IconButton
          icon={ChevronLeft}
          label="Back"
          appearance="filled"
          size={26}
          onPress={() => (router.canGoBack() ? router.back() : router.replace(routes.home))}
        />
      </View>
      {data ? (
        <Animated.Text
          numberOfLines={1}
          style={[styles.barTitle, { top: insets.top + 14, left: layout.gutter + 48, opacity: barOpacity }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {data.title}
        </Animated.Text>
      ) : null}
    </View>
  );

  if (title.isError && !data) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 56 }]}>
        {back}
        <ErrorState error={title.error} onRetry={() => void title.refetch()} />
      </View>
    );
  }

  const main = (
    <>
      <Hero detail={data} width={leftWidth} topInset={insets.top} gutter={layout.gutter} />
      <View style={[styles.info, { paddingHorizontal: layout.gutter }]}>
        {data ? <Info detail={data} from={from} /> : <InfoSkeleton />}
      </View>
    </>
  );
  const secondary = data ? (
    <Secondary detail={data} width={rightWidth} from={from} twoPane={layout.twoPane} />
  ) : (
    <View style={{ paddingTop: 16 }}>
      <PosterGridSkeleton count={6} width={rightWidth} />
    </View>
  );

  if (layout.twoPane) {
    return (
      <View style={[styles.screen, styles.row]}>
        <ScrollView
          style={{ width: leftWidth, flexGrow: 0 }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          {main}
        </ScrollView>
        <ScrollView
          style={styles.rightPane}
          contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 }}
        >
          {secondary}
        </ScrollView>
        {back}
      </View>
    );
  }
  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {main}
        {secondary}
      </ScrollView>
      {back}
    </View>
  );
}

function Hero({
  detail,
  width,
  topInset,
  gutter,
}: {
  detail: TitleDetail | undefined;
  width: number;
  topInset: number;
  gutter: number;
}) {
  const api = useApi();
  const height = Math.round(width * 0.5625) + topInset;
  const logo = detail?.images.logo ? api.image(detail.images.logo, imageWidthFor(240)) : null;
  return (
    <View style={{ width, height }}>
      {detail ? (
        <Artwork
          imageKey={detail.images.backdrop ?? detail.images.thumb}
          width={width}
          aspectRatio={width / height}
          rounded={false}
          priority="high"
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Skeleton style={[StyleSheet.absoluteFill, { borderRadius: 0 }]} />
      )}
      <LinearGradient colors={[...heroFade]} locations={[0.45, 0.8, 1]} style={StyleSheet.absoluteFill} />
      {logo && detail ? (
        <Image
          source={{ uri: logo }}
          style={[styles.heroLogo, { left: gutter, maxWidth: width - gutter * 2 }]}
          contentFit="contain"
          contentPosition="left bottom"
          accessible
          accessibilityLabel={detail.title}
          accessibilityRole="header"
        />
      ) : null}
    </View>
  );
}

function Info({ detail, from }: { detail: TitleDetail; from: string }) {
  const progress = detail.userState.progress ?? 0;
  // Scheduled titles show their release date where Play would be; a show's next season gets a header line.
  const play = titlePlayState(detail);
  const target = play.kind === 'play' ? play.target : null;
  const newSeason = newSeasonLabel(detail);
  const quality = qualityLabel(detail.availableQualities);
  const meta = metaLine([
    formatTitleYears(detail),
    detail.type === 'movie'
      ? formatRuntime(detail.runtimeMinutes)
      : detail.seasons.length
        ? `${detail.seasons.length} season${detail.seasons.length === 1 ? '' : 's'}`
        : null,
  ]);
  const directors = detail.crew.filter((p) => p.role === 'director' || p.role === 'creator');
  const resuming = !!target && target.positionMs > 0;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        {detail.images.logo ? null : (
          <Text variant="display" accessibilityRole="header">
            {detail.title}
          </Text>
        )}
        <View style={styles.metaRow}>
          {meta ? (
            <Text variant="label" tone="muted">
              {meta}
            </Text>
          ) : null}
          <Badge label={formatMaturity(detail.maturityLevel, detail.contentRating)} tone="outline" />
          {quality ? <Badge label={quality} tone="outline" /> : null}
        </View>
        {detail.badge ? <Badge label={detail.badge} tone="highlight" /> : null}
        {newSeason ? (
          <View style={styles.newSeason} testID="title-new-season">
            <CalendarClock size={14} color={colors.highlight} />
            <Text variant="caption" tone="highlight">
              {newSeason}
            </Text>
          </View>
        ) : null}
      </View>

      {target ? (
        <View style={{ gap: 8 }}>
          <Button
            label={target.label}
            icon={Play}
            variant="light"
            size="lg"
            block
            accessibilityLabel={`${target.label}: ${detail.title}`}
            onPress={() =>
              router.push(
                routes.watch(detail.id, {
                  episodeId: target.episodeId,
                  t: resuming ? target.positionMs / 1000 : null,
                  from,
                }),
              )
            }
          />
          {resuming ? (
            <>
              <ProgressBar value={progress} label="Watched so far" />
              <Button
                label="Start over"
                icon={RotateCcw}
                variant="secondary"
                block
                onPress={() =>
                  router.push(routes.watch(detail.id, { episodeId: target.episodeId, t: 0, from }))
                }
              />
            </>
          ) : null}
        </View>
      ) : play.kind === 'coming' ? (
        // Not a button: nothing to play before the release date (My List and ratings below still work).
        <View
          style={styles.coming}
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${detail.title}: ${play.label}`}
          testID="title-coming-soon"
        >
          <CalendarClock size={20} color={colors.text} />
          <Text variant="label" style={styles.comingText}>
            {play.label}
          </Text>
        </View>
      ) : (
        <Text tone="muted">This title can’t be played right now.</Text>
      )}

      {detail.tagline ? (
        <Text variant="bodyStrong" style={{ fontStyle: 'italic' }}>
          {detail.tagline}
        </Text>
      ) : null}
      {detail.overview ? <Text tone="muted">{detail.overview}</Text> : null}
      <Credits label="Starring" people={detail.cast.slice(0, 6)} />
      <Credits label={detail.type === 'show' ? 'Created by' : 'Directed by'} people={directors.slice(0, 3)} />
      {detail.genres.length ? (
        <Text variant="caption" tone="muted">
          <Text variant="caption" tone="subtle">
            Genres:{' '}
          </Text>
          {detail.genres.join(', ')}
        </Text>
      ) : null}

      <TitleActions
        titleId={detail.id}
        title={detail.title}
        inMyList={detail.userState.inMyList}
        rating={detail.userState.rating}
      />
    </View>
  );
}

function Credits({ label, people }: { label: string; people: CreditPerson[] }) {
  if (!people.length) return null;
  return (
    <View style={styles.credits}>
      <Text variant="caption" tone="subtle">
        {label}:
      </Text>
      {people.map((person, i) => (
        <Text
          key={`${person.id}-${i}`}
          variant="caption"
          tone="muted"
          accessibilityRole="link"
          accessibilityHint="Shows more titles with this person"
          onPress={() => router.push(routes.person(person.id))}
          style={styles.creditName}
        >
          {person.name}
          {i < people.length - 1 ? ',' : ''}
        </Text>
      ))}
    </View>
  );
}

function Secondary({
  detail,
  width,
  from,
  twoPane,
}: {
  detail: TitleDetail;
  width: number;
  from: string;
  twoPane: boolean;
}) {
  const layout = useAppLayout();
  const similar = useSimilar(detail.id, { limit: 18 });
  const isShow = detail.type === 'show' && detail.seasons.length > 0;
  const [tab, setTab] = useState<'episodes' | 'similar'>(isShow ? 'episodes' : 'similar');
  const pad = layout.gutter;
  const columns = twoPane ? Math.max(3, Math.min(6, Math.floor(width / 150))) : layout.gridColumns;
  // Open the season of the episode "Play" / "Resume" continues with ("Resume S2:E3").
  const targetSeason = /\bS(\d+):E\d+/.exec(detail.playTarget?.label ?? '')?.[1];
  const initialSeason =
    targetSeason && detail.seasons.some((s) => s.seasonNumber === Number(targetSeason))
      ? Number(targetSeason)
      : null;

  return (
    <View style={{ gap: 16, paddingTop: twoPane ? 0 : 8 }}>
      {isShow ? (
        <View style={[styles.tabs, { paddingHorizontal: pad }]} accessibilityRole="tablist">
          <Chip
            role="tab"
            label="Episodes"
            selected={tab === 'episodes'}
            onPress={() => setTab('episodes')}
          />
          <Chip
            role="tab"
            label="More like this"
            selected={tab === 'similar'}
            onPress={() => setTab('similar')}
          />
        </View>
      ) : (
        <Text variant="heading" style={{ paddingHorizontal: pad }} accessibilityRole="header">
          More like this
        </Text>
      )}
      {isShow && tab === 'episodes' ? (
        <View style={{ paddingHorizontal: pad }}>
          <Episodes
            titleId={detail.id}
            seasons={detail.seasons}
            initialSeason={initialSeason}
            width={width - pad * 2}
            from={from}
          />
        </View>
      ) : similar.data ? (
        similar.data.length ? (
          <PosterGrid items={similar.data} width={width} columns={columns} />
        ) : (
          <Text tone="muted" style={{ paddingHorizontal: pad }}>
            No similar titles yet.
          </Text>
        )
      ) : similar.isError ? (
        <ErrorState error={similar.error} onRetry={() => void similar.refetch()} style={{ flex: 0 }} />
      ) : (
        <PosterGridSkeleton count={columns * 2} width={width} />
      )}
    </View>
  );
}

function InfoSkeleton() {
  return (
    <View style={{ gap: 12 }}>
      <Skeleton style={{ width: '70%', height: 30 }} />
      <Skeleton style={{ width: '45%', height: 16 }} />
      <Skeleton style={{ width: '100%', height: 52 }} />
      <Skeleton style={{ width: '100%', height: 14 }} />
      <Skeleton style={{ width: '90%', height: 14 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  row: { flexDirection: 'row' },
  rightPane: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border },
  topBar: { position: 'absolute', top: 0, left: 0, zIndex: 10 },
  topBarFill: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  back: { position: 'absolute' },
  barTitle: { position: 'absolute', right: 16, color: colors.text, fontFamily: fonts.display, fontSize: 17 },
  heroLogo: { position: 'absolute', bottom: 8, width: 220, height: 80 },
  info: { marginTop: 8, paddingBottom: 16 },
  newSeason: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  coming: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  comingText: { fontFamily: fonts.bold, fontSize: 16 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  credits: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, rowGap: 2 },
  creditName: { textDecorationLine: 'underline', textDecorationColor: colors.borderStrong },
  tabs: { flexDirection: 'row', gap: 8 },
});
