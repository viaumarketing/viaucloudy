import {
  formatQuality,
  formatSeasonName,
  useRateTitle,
  useSeason,
  useSetInMyList,
  useSimilar,
  useTitle,
} from '@viaucloudy/app-core';
import type { CreditPerson, Episode, RowItem, TitleDetail } from '@viaucloudy/contracts';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, CalendarClock, Check, ChevronDown, Heart, ListVideo, Play, Plus, RotateCcw, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { languageName } from '../../lib/format';
import { useBackHandler } from '../../tv/back';
import { focusElement } from '../../tv/engine';
import { Focusable } from '../../tv/Focusable';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { TVFocusGuideView } from '../../tv/primitives';
import { Artwork } from '../../ui/Artwork';
import { Avatar } from '../../ui/Avatar';
import { Backdrop } from '../../ui/Backdrop';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { useToast } from '../../ui/Toast';
import { card, colors, safe, u } from '../../ui/theme';
import { TitleCard } from '../browse/TitleCard';
import { TitleLogo, TitleMeta } from '../browse/TitleMeta';
import { watchHref } from '../player/links';
import { MenuOption } from '../player/PlayerOverlays';
import { EPISODE_WIDTH, EpisodeCard } from './EpisodeCard';
import { newSeasonLabel, seasonComingLabel, titlePlayState } from './comingSoon';
import { episodeFocusTargetId, initialSeasonNumber } from './seasons';

const LEFT = safe.x + u(24);

/** GET /titles/{id}: details, play / resume, My List, rating, seasons & episodes, more like this, cast. */
export function TitleScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : null;
  const router = useRouter();
  const title = useTitle(id);

  if (title.isError && !title.data) {
    return (
      <View style={styles.screen}>
        <ErrorState error={title.error} onRetry={() => void title.refetch()} />
        <View style={styles.backCorner}>
          <Button label="Back" icon={ArrowLeft} variant="ghost" onPress={() => router.back()} />
        </View>
      </View>
    );
  }
  if (!title.data) return <TitleSkeleton />;
  return (
    <FocusMemoryScope>
      <TitleContent title={title.data} />
    </FocusMemoryScope>
  );
}

function TitleContent({ title }: { title: TitleDetail }) {
  const scroll = useRef<ScrollViewInstance>(null);
  const sections = useRef<Record<string, number>>({});
  const similar = useSimilar(title.id, { limit: 20 });
  const isShow = title.type === 'show';

  const scrollToSection = useCallback((key: string) => {
    const y = sections.current[key];
    if (y != null) scroll.current?.scrollTo({ y: Math.max(0, y - u(96)), animated: true });
  }, []);
  const scrollTop = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: true }), []);
  // "Episodes": straight to the episode Play would start (else the season's first), not just a scroll.
  const episodeTarget = useRef<unknown>(null);
  const showEpisodes = useCallback(() => {
    scrollToSection('episodes');
    setTimeout(() => focusElement(episodeTarget.current), 60);
  }, [scrollToSection]);

  const directors = title.crew.filter((person) => person.role === 'director' || person.role === 'creator');
  const people = useMemo(() => dedupePeople([...title.cast, ...directors]), [title.cast, directors]);

  return (
    <View style={styles.screen} testID="title-screen">
      <Backdrop imageKey={title.images.backdrop} />
      <ScrollView ref={scroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: u(120) }}>
        <View style={styles.top}>
          <TitleLogo title={title.title} logo={title.images.logo} maxWidth={680} maxHeight={190} />
          <View style={{ marginTop: u(28) }}>
            <TitleMeta title={title} genres={3} />
          </View>
          <NewSeasonLine title={title} />
          <QualityLine title={title} />
          {title.tagline ? (
            <Text variant="bodyLarge" weight="semibold" style={{ marginTop: u(24) }} numberOfLines={1}>
              {title.tagline}
            </Text>
          ) : null}
          {title.overview ? (
            <Text variant="bodyLarge" tone="muted" numberOfLines={4} style={{ marginTop: u(14), maxWidth: u(1000) }}>
              {title.overview}
            </Text>
          ) : null}
          <Credits title={title} />
          <Actions title={title} onFocus={scrollTop} onEpisodes={isShow ? showEpisodes : undefined} />
        </View>

        {isShow && title.seasons.length > 0 ? (
          <View onLayout={(event) => void (sections.current.episodes = event.nativeEvent.layout.y)}>
            <Seasons title={title} onFocus={() => scrollToSection('episodes')} episodeFocusRef={episodeTarget} />
          </View>
        ) : null}

        {similar.data && similar.data.length > 0 ? (
          <View onLayout={(event) => void (sections.current.similar = event.nativeEvent.layout.y)}>
            <SectionTitle>More like this</SectionTitle>
            <CardRow items={similar.data} onFocus={() => scrollToSection('similar')} />
          </View>
        ) : null}

        {people.length > 0 ? (
          <View onLayout={(event) => void (sections.current.people = event.nativeEvent.layout.y)}>
            <SectionTitle>Cast & crew</SectionTitle>
            <PeopleRow people={people} onFocus={() => scrollToSection('people')} />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

/** A playable show announcing its next season: "Season 2 · Coming December 12". */
function NewSeasonLine({ title }: { title: TitleDetail }) {
  const label = newSeasonLabel(title);
  if (!label) return null;
  return (
    <View style={styles.newSeason} testID="title-new-season">
      <Icon icon={CalendarClock} size={30} color={colors.highlight} />
      <Text variant="body" tone="highlight" weight="semibold" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function QualityLine({ title }: { title: TitleDetail }) {
  const best = title.availableQualities[title.availableQualities.length - 1];
  const audio = title.audioLanguages.slice(0, 3).map((code) => languageName(code));
  const subtitles = title.subtitleLanguages.slice(0, 4).map((code) => languageName(code));
  if (!best && audio.length === 0 && subtitles.length === 0) return null;
  return (
    <View style={styles.qualityLine}>
      {best ? <Badge label={formatQuality(best)} tone="glass" /> : null}
      {audio.length ? (
        <Text variant="body" tone="muted" numberOfLines={1}>
          {`Audio: ${audio.join(', ')}`}
        </Text>
      ) : null}
      {subtitles.length ? (
        <Text variant="body" tone="muted" numberOfLines={1}>
          {`Subtitles: ${subtitles.join(', ')}`}
        </Text>
      ) : null}
    </View>
  );
}

function Credits({ title }: { title: TitleDetail }) {
  const cast = title.cast.slice(0, 4).map((person) => person.name);
  const directors = title.crew.filter((person) => person.role === 'director').map((person) => person.name);
  const creators = title.crew.filter((person) => person.role === 'creator').map((person) => person.name);
  const lines = [
    cast.length ? `Starring ${cast.join(', ')}` : null,
    creators.length ? `Created by ${creators.join(', ')}` : directors.length ? `Directed by ${directors.join(', ')}` : null,
  ].filter((line): line is string => Boolean(line));
  if (!lines.length) return null;
  return (
    <View style={{ marginTop: u(18), gap: u(4) }}>
      {lines.map((line) => (
        <Text key={line} variant="body" tone="subtle" numberOfLines={1} style={{ maxWidth: u(1100) }}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const RATINGS = [
  { value: 'down' as const, label: 'Not for me', icon: ThumbsDown },
  { value: 'up' as const, label: 'I like this', icon: ThumbsUp },
  { value: 'love' as const, label: 'Love this!', icon: Heart },
];

function Actions({ title, onFocus, onEpisodes }: { title: TitleDetail; onFocus: () => void; onEpisodes?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const setInMyList = useSetInMyList();
  const rate = useRateTitle();
  const [rating, setRating] = useState(false);
  // The choices replace the Rate button: once they close, focus goes back to it (not lost with them).
  const [rateClosed, setRateClosed] = useState(false);
  const setRatingOpen = useCallback((open: boolean) => {
    setRating(open);
    if (!open) setRateClosed(true);
  }, []);
  const inMyList = title.userState.inMyList;
  const play = titlePlayState(title);
  const target = play.kind === 'play' ? play.target : null;
  const current = title.userState.rating;
  const currentRating = RATINGS.find((option) => option.value === current);

  useBackHandler(() => {
    setRatingOpen(false);
    return true;
  }, rating);

  return (
    // Right at the end of a row never drops diagonally into the cards below.
    <TVFocusGuideView autoFocus trapFocusRight style={styles.actions}>
      {target ? (
        <Button
          label={target.label}
          icon={Play}
          variant="primary"
          size="lg"
          hasTVPreferredFocus
          progress={target.positionMs > 0 ? title.userState.progress : null}
          onFocus={onFocus}
          onPress={() => router.push(watchHref({ titleId: title.id, episodeId: target.episodeId, positionMs: target.positionMs }))}
          testID="title-play"
        />
      ) : (
        // Nothing to play (scheduled: "Coming December 12"): a label, not a button, so focus never rests on a dead
        // control; it starts on the next action instead (Episodes, else My List).
        <StatusLabel label={play.kind === 'coming' ? play.label : 'Not available yet'} coming={play.kind === 'coming'} />
      )}
      {target && target.positionMs > 0 ? (
        <Button
          label="Start over"
          icon={RotateCcw}
          size="lg"
          onFocus={onFocus}
          onPress={() => router.push(watchHref({ titleId: title.id, episodeId: target.episodeId, fromBeginning: true }))}
        />
      ) : null}
      {onEpisodes ? (
        <Button
          label="Episodes"
          icon={ListVideo}
          size="lg"
          hasTVPreferredFocus={!target}
          onFocus={onFocus}
          onPress={onEpisodes}
          testID="title-episodes"
        />
      ) : null}
      <Button
        label={inMyList ? 'In My List' : 'My List'}
        icon={inMyList ? Check : Plus}
        size="lg"
        selected={inMyList}
        hasTVPreferredFocus={!target && !onEpisodes}
        onFocus={onFocus}
        onPress={() => {
          setInMyList.mutate({ titleId: title.id, inMyList: !inMyList }, { onError: () => toast.show('Couldn’t update My List. Try again.') });
        }}
        testID="title-my-list"
      />
      {rating ? (
        RATINGS.map((option) => (
          <Button
            key={option.value}
            label={option.label}
            icon={option.icon}
            iconOnly
            size="lg"
            selected={current === option.value}
            hasTVPreferredFocus={(current ?? 'up') === option.value}
            onFocus={onFocus}
            onPress={() => {
              const next = current === option.value ? null : option.value;
              rate.mutate({ titleId: title.id, rating: next }, { onError: () => toast.show('Couldn’t save your rating. Try again.') });
              toast.show(next ? `Rated: ${option.label}` : 'Rating removed');
              setRatingOpen(false);
            }}
          />
        ))
      ) : (
        <Button
          label={currentRating ? currentRating.label : 'Rate'}
          icon={currentRating?.icon ?? ThumbsUp}
          size="lg"
          selected={Boolean(currentRating)}
          hasTVPreferredFocus={rateClosed}
          onFocus={onFocus}
          onPress={() => setRatingOpen(true)}
          testID="title-rate"
        />
      )}
    </TVFocusGuideView>
  );
}

/** Where Play would be when there is nothing to play: never focusable (no `accessible` either: on Android TV that makes a view focusable). */
function StatusLabel({ label, coming }: { label: string; coming: boolean }) {
  return (
    <View style={styles.status} testID={coming ? 'title-coming-soon' : 'title-unavailable'}>
      {coming ? <Icon icon={CalendarClock} size={38} /> : null}
      <Text variant="label" weight="semibold" numberOfLines={1} style={{ fontSize: u(30) }}>
        {label}
      </Text>
    </View>
  );
}

function Seasons({
  title,
  onFocus,
  episodeFocusRef,
}: {
  title: TitleDetail;
  onFocus: () => void;
  /** Set to the card "Episodes" focuses: the play target's episode when it is in this season, else the first. */
  episodeFocusRef: { current: unknown };
}) {
  const router = useRouter();
  const target = title.playTarget;
  const seasons = title.seasons;
  // Open on the season of the episode Play would start ("Resume S2:E3" → season 2).
  const [seasonNumber, setSeasonNumber] = useState<number>(() => initialSeasonNumber(title));
  const season = useSeason(title.id, seasonNumber);
  const [menuOpen, setMenuOpen] = useState(false);
  const currentSeason = seasons.find((s) => s.seasonNumber === seasonNumber);
  const currentName = currentSeason ? currentSeason.name || formatSeasonName(currentSeason.seasonNumber) : formatSeasonName(seasonNumber);
  const currentComing = currentSeason ? seasonComingLabel(currentSeason) : '';
  const episodes = season.data?.episodes ?? [];
  const list = useRef<FlatList<Episode>>(null);
  const targetSeasonFound = useRef(false);
  const focusTargetId = episodeFocusTargetId(episodes, target?.episodeId);

  // Once the play target's episode is known, start on its season.
  useEffect(() => {
    if (targetSeasonFound.current || !target?.episodeId) return;
    if (episodes.some((episode) => episode.id === target.episodeId)) {
      targetSeasonFound.current = true;
      const index = episodes.findIndex((episode) => episode.id === target.episodeId);
      if (index > 0) setTimeout(() => list.current?.scrollToOffset({ offset: u(index * (EPISODE_WIDTH + 28)), animated: false }), 0);
    }
  }, [episodes, target?.episodeId]);

  const onEpisodeFocus = useCallback(
    (_episode: Episode, index: number) => {
      onFocus();
      list.current?.scrollToOffset({ offset: u(index * (EPISODE_WIDTH + 28)), animated: true });
    },
    [onFocus],
  );
  const play = useCallback(
    (episode: Episode) => router.push(watchHref({ titleId: title.id, episodeId: episode.id })),
    [router, title.id],
  );

  return (
    <View>
      <SectionTitle>Episodes</SectionTitle>
      {seasons.length > 1 ? (
        // A dropdown, not a row of tabs: any number of seasons fits (a row ran off the screen after about ten).
        <View style={styles.seasonPicker}>
          <Focusable
            onFocus={onFocus}
            onPress={() => setMenuOpen(true)}
            focusScale={1.05}
            radius={u(999)}
            accessibilityRole="button"
            accessibilityLabel={`${currentName}, ${currentSeason?.episodeCount ?? 0} episodes${currentComing ? `, ${currentComing}` : ''}. Choose a season`}
            testID="season-picker"
            contentStyle={({ focused }) => [styles.seasonTab, { backgroundColor: focused ? colors.text : 'rgba(255,255,255,0.1)' }]}
          >
            {({ focused }) => (
              <View style={styles.seasonTabText}>
                <Text variant="label" tone={focused ? 'onLight' : 'default'} weight="bold">
                  {currentName}
                </Text>
                {currentComing ? (
                  <Text variant="caption" tone={focused ? 'onLight' : 'highlight'} weight="semibold" numberOfLines={1}>
                    {currentComing}
                  </Text>
                ) : null}
                <Icon icon={ChevronDown} size={28} color={focused ? colors.onLight : colors.text} />
              </View>
            )}
          </Focusable>
          <Text variant="caption" tone="muted">
            {`${seasons.length} seasons`}
          </Text>
        </View>
      ) : null}
      {menuOpen ? (
        <Dialog onClose={() => setMenuOpen(false)} placement="right" testID="season-menu">
          <Text variant="heading">Seasons</Text>
          <ScrollView style={{ marginTop: u(24) }} showsVerticalScrollIndicator={false}>
            {seasons.map((s) => {
              const coming = seasonComingLabel(s);
              const episodesLabel = `${s.episodeCount} ${s.episodeCount === 1 ? 'episode' : 'episodes'}`;
              return (
                <MenuOption
                  key={s.id}
                  label={s.name || formatSeasonName(s.seasonNumber)}
                  detail={coming ? `${episodesLabel} · ${coming}` : episodesLabel}
                  selected={s.seasonNumber === seasonNumber}
                  preferred={s.seasonNumber === seasonNumber}
                  onPress={() => {
                    setSeasonNumber(s.seasonNumber);
                    setMenuOpen(false);
                  }}
                />
              );
            })}
          </ScrollView>
        </Dialog>
      ) : null}
      <TVFocusGuideView autoFocus trapFocusRight>
        {season.isLoading && episodes.length === 0 ? (
          <View style={[styles.episodes, { flexDirection: 'row', gap: u(28) }]}>
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} style={{ width: u(EPISODE_WIDTH), height: u(392), borderRadius: u(14) }} />
            ))}
          </View>
        ) : season.isError ? (
          <Text variant="body" tone="danger" style={{ marginLeft: LEFT, marginVertical: u(24) }}>
            Couldn’t load the episodes of this season.
          </Text>
        ) : (
          <FlatList
            ref={list}
            horizontal
            data={episodes}
            keyExtractor={(episode) => episode.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.episodes}
            ItemSeparatorComponent={() => <View style={{ width: u(28) }} />}
            renderItem={({ item, index }) => (
              <EpisodeCard
                episode={item}
                index={index}
                current={item.id === target?.episodeId}
                focusRef={
                  item.id === focusTargetId
                    ? (node: unknown) => {
                        if (node) episodeFocusRef.current = node;
                      }
                    : undefined
                }
                onPress={play}
                onFocus={onEpisodeFocus}
              />
            )}
          />
        )}
      </TVFocusGuideView>
    </View>
  );
}

function CardRow({ items, onFocus }: { items: RowItem[]; onFocus: () => void }) {
  const router = useRouter();
  const list = useRef<FlatList<RowItem>>(null);
  const focus = useCallback(
    (_item: RowItem, index: number) => {
      onFocus();
      list.current?.scrollToOffset({ offset: u(index * (card.landscapeWidth + card.gap)), animated: true });
    },
    [onFocus],
  );
  const press = useCallback((item: RowItem) => router.push(`/title/${item.id}`), [router]);
  return (
    <TVFocusGuideView autoFocus trapFocusRight>
      <FlatList
        ref={list}
        horizontal
        data={items}
        keyExtractor={(item) => item.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.cards}
        ItemSeparatorComponent={() => <View style={{ width: u(card.gap) }} />}
        renderItem={({ item, index }) => <TitleCard item={item} index={index} onFocusItem={focus} onPressItem={press} />}
      />
    </TVFocusGuideView>
  );
}

function PeopleRow({ people, onFocus }: { people: CreditPerson[]; onFocus: () => void }) {
  const router = useRouter();
  return (
    <TVFocusGuideView autoFocus trapFocusRight>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
        {people.map((person) => (
          <Focusable
            key={`${person.id}-${person.role}`}
            onPress={() => router.push(`/person/${person.id}`)}
            onFocus={onFocus}
            focusScale={1.08}
            ring={false}
            accessibilityLabel={`${person.name}${person.character ? ` as ${person.character}` : ''}`}
            style={{ width: u(200) }}
          >
            {({ focused }) => (
              <View style={{ alignItems: 'center' }}>
                <View style={[styles.personRing, { borderColor: focused ? colors.focusRing : 'transparent' }]}>
                  <PersonPhoto person={person} />
                </View>
                <Text variant="label" align="center" numberOfLines={1} style={{ marginTop: u(14) }}>
                  {person.name}
                </Text>
                <Text variant="caption" tone="muted" align="center" numberOfLines={1}>
                  {person.character ?? roleLabel(person.role)}
                </Text>
              </View>
            )}
          </Focusable>
        ))}
      </ScrollView>
    </TVFocusGuideView>
  );
}

function PersonPhoto({ person }: { person: CreditPerson }) {
  // Headshots are 2:3: cropped into the circle; people without one get their initial.
  return (
    <View style={styles.personPhoto}>
      {person.profileImage ? (
        <Artwork imageKey={person.profileImage} width={185} style={{ width: u(160), height: u(160) }} />
      ) : (
        <Avatar name={person.name} size={160} radius={80} />
      )}
    </View>
  );
}

function roleLabel(role: CreditPerson['role']): string {
  switch (role) {
    case 'director':
      return 'Director';
    case 'creator':
      return 'Creator';
    case 'writer':
      return 'Writer';
    case 'producer':
      return 'Producer';
    default:
      return '';
  }
}

function dedupePeople(people: CreditPerson[]): CreditPerson[] {
  const seen = new Set<string>();
  return people.filter((person) => {
    if (seen.has(person.id)) return false;
    seen.add(person.id);
    return true;
  });
}

function SectionTitle({ children }: { children: string }) {
  return (
    <Text variant="heading" style={styles.sectionTitle} accessibilityRole="header">
      {children}
    </Text>
  );
}

function TitleSkeleton() {
  return (
    <View style={[styles.screen, { paddingLeft: LEFT, paddingTop: u(150) }]} accessibilityLabel="Loading">
      <Skeleton style={{ width: u(620), height: u(150), borderRadius: u(12) }} />
      <Skeleton style={{ width: u(520), height: u(34), borderRadius: u(8), marginTop: u(32) }} />
      <Skeleton style={{ width: u(960), height: u(150), borderRadius: u(8), marginTop: u(28) }} />
      <View style={{ flexDirection: 'row', gap: u(24), marginTop: u(48) }}>
        <Skeleton style={{ width: u(280), height: u(84), borderRadius: u(14) }} />
        <Skeleton style={{ width: u(200), height: u(84), borderRadius: u(14) }} />
        <Skeleton style={{ width: u(200), height: u(84), borderRadius: u(14) }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  backCorner: { position: 'absolute', top: safe.y, left: LEFT },
  top: { minHeight: u(1080 - 200), paddingLeft: LEFT, paddingTop: u(140), paddingRight: safe.x },
  newSeason: { flexDirection: 'row', alignItems: 'center', gap: u(12), marginTop: u(14) },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(16),
    height: u(84),
    paddingHorizontal: u(40),
    borderRadius: u(14),
    borderWidth: u(2),
    borderColor: colors.borderStrong,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  qualityLine: { flexDirection: 'row', alignItems: 'center', gap: u(20), marginTop: u(14) },
  actions: { flexDirection: 'row', alignItems: 'center', gap: u(24), marginTop: u(48), paddingVertical: u(12) },
  sectionTitle: { marginLeft: LEFT, marginTop: u(48), marginBottom: u(8) },
  seasonPicker: { flexDirection: 'row', alignItems: 'center', gap: u(24), paddingLeft: LEFT, paddingVertical: u(16) },
  seasonTabText: { flexDirection: 'row', alignItems: 'center', gap: u(14) },
  seasonTab: { paddingHorizontal: u(28), height: u(56), alignItems: 'center', justifyContent: 'center', borderRadius: u(999) },
  episodes: { paddingLeft: LEFT, paddingRight: u(240), paddingVertical: u(24) },
  cards: { paddingLeft: LEFT, paddingRight: u(240), paddingVertical: u(22) },
  people: { paddingLeft: LEFT, paddingRight: u(240), paddingVertical: u(20), gap: u(24) },
  personRing: { borderWidth: u(5), borderRadius: u(90), padding: u(4) },
  personPhoto: { width: u(160), height: u(160), borderRadius: u(80), overflow: 'hidden' },
});
