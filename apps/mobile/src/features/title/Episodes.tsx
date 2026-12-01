import { formatRuntime, isEpisodeWatched, useSeason } from '@viaucloudy/app-core';
import type { Episode, SeasonSummary } from '@viaucloudy/contracts';
import { router } from 'expo-router';
import { ChevronDown, CircleCheck, Play } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { routes } from '../../lib/routes';
import { Badge } from '../../ui/Badge';
import { Artwork } from '../../ui/Artwork';
import { ListRow } from '../../ui/ListRow';
import { ProgressBar } from '../../ui/ProgressBar';
import { Sheet } from '../../ui/Sheet';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, radii } from '../../ui/theme';
import { episodeStatus, seasonComingLabel } from './comingSoon';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

/** Season picker + the season's episodes (progress, availability); tap an episode to play it. */
export function Episodes({
  titleId,
  seasons,
  initialSeason,
  width,
  from,
}: {
  titleId: string;
  seasons: SeasonSummary[];
  initialSeason: number | null;
  width: number;
  from: string;
}) {
  const [seasonNumber, setSeasonNumber] = useState<number>(initialSeason ?? seasons[0]?.seasonNumber ?? 1);
  const [picking, setPicking] = useState(false);
  const season = useSeason(titleId, seasonNumber);
  const current = seasons.find((s) => s.seasonNumber === seasonNumber) ?? seasons[0];
  const currentComing = current ? seasonComingLabel(current) : '';
  const stillWidth = Math.min(Math.round(width * 0.36), 200);

  return (
    <View style={styles.wrap}>
      {seasons.length > 1 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Season: ${current?.name ?? ''}${currentComing ? `, ${currentComing}` : ''}. Change season`}
          onPress={() => setPicking(true)}
          style={(state) => {
            const { pressed, focused } = state as WebPressState;
            return [styles.seasonButton, pressed && { opacity: 0.8 }, focused && styles.focused];
          }}
        >
          <Text variant="bodyStrong">{current?.name}</Text>
          {currentComing ? <Badge label={currentComing} tone="highlight" style={styles.seasonBadge} /> : null}
          <ChevronDown size={18} color={colors.text} />
        </Pressable>
      ) : current ? (
        <View style={styles.seasonTitle}>
          <Text variant="heading" accessibilityRole="header">
            {current.name}
          </Text>
          {currentComing ? <Badge label={currentComing} tone="highlight" style={styles.seasonBadge} /> : null}
        </View>
      ) : null}

      {season.isError && !season.data ? (
        <ErrorState error={season.error} onRetry={() => void season.refetch()} style={{ flex: 0 }} />
      ) : !season.data ? (
        [0, 1, 2].map((i) => (
          <View key={i} style={styles.episode}>
            <View style={styles.episodeTop}>
              <Skeleton style={{ width: stillWidth, aspectRatio: 16 / 9 }} />
              <View style={{ flex: 1, gap: 8 }}>
                <Skeleton style={{ width: '80%', height: 16 }} />
                <Skeleton style={{ width: '40%', height: 12 }} />
              </View>
            </View>
          </View>
        ))
      ) : (
        <View accessibilityRole="list" style={{ gap: 4, opacity: season.isPlaceholderData ? 0.6 : 1 }}>
          {season.data.episodes.map((episode) => (
            <EpisodeRow
              key={episode.id}
              episode={episode}
              stillWidth={stillWidth}
              titleId={titleId}
              from={from}
            />
          ))}
        </View>
      )}

      <Sheet visible={picking} title="Seasons" onClose={() => setPicking(false)} maxWidth={440}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Seasons">
          {seasons.map((s) => {
            const coming = seasonComingLabel(s);
            return (
              <ListRow
                key={s.id}
                title={coming ? `${s.name} · ${coming}` : s.name}
                subtitle={`${s.episodeCount} episode${s.episodeCount === 1 ? '' : 's'}`}
                checked={s.seasonNumber === seasonNumber}
                trailing={
                  s.seasonNumber === seasonNumber ? (
                    <CircleCheck size={22} color={colors.primary} />
                  ) : (
                    <View />
                  )
                }
                onPress={() => {
                  setSeasonNumber(s.seasonNumber);
                  setPicking(false);
                }}
              />
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}

function EpisodeRow({
  episode,
  stillWidth,
  titleId,
  from,
}: {
  episode: Episode;
  stillWidth: number;
  titleId: string;
  from: string;
}) {
  const inProgress = !episode.completed && (episode.progress ?? 0) > 0;
  const play = () =>
    router.push(
      routes.watch(titleId, {
        episodeId: episode.id,
        t: inProgress && episode.positionMs ? episode.positionMs / 1000 : null,
        from,
      }),
    );
  const runtime = episode.runtimeMinutes ? formatRuntime(episode.runtimeMinutes) : '';
  // Scheduled episodes ("Coming December 12") are announced, not dimmed like missing ones; neither plays.
  const { playable, comingSoon, label: status } = episodeStatus(episode, runtime);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Episode ${episode.episodeNumber}: ${episode.name}${runtime ? `, ${runtime}` : ''}${isEpisodeWatched(episode) ? ', watched' : inProgress ? ', in progress' : ''}${comingSoon ? `, ${status}` : ''}`}
      accessibilityState={{ disabled: !playable }}
      accessibilityHint={playable ? 'Plays the episode' : undefined}
      disabled={!playable}
      onPress={playable ? play : undefined}
      testID={`episode-${episode.seasonNumber}-${episode.episodeNumber}`}
      style={(state) => {
        const { pressed, focused } = state as WebPressState;
        return [
          styles.episode,
          pressed && styles.pressed,
          focused && styles.focused,
          !playable && !comingSoon && styles.unavailable,
        ];
      }}
    >
      <View style={styles.episodeTop}>
        <View>
          <Artwork
            imageKey={episode.still}
            width={stillWidth}
            aspectRatio={16 / 9}
            fallbackLabel={`Episode ${episode.episodeNumber}`}
          />
          {playable ? (
            <View style={styles.playBadge} pointerEvents="none">
              <Play size={16} color={colors.text} fill={colors.text} />
            </View>
          ) : null}
          {inProgress ? <ProgressBar value={episode.progress ?? 0} style={styles.progress} /> : null}
        </View>
        <View style={styles.episodeText}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {episode.episodeNumber}. {episode.name}
          </Text>
          <View style={styles.statusRow}>
            {comingSoon ? (
              <Badge label={status} tone="highlight" />
            ) : (
              <>
                {isEpisodeWatched(episode) ? <CircleCheck size={14} color={colors.success} /> : null}
                <Text variant="caption" tone="muted">
                  {isEpisodeWatched(episode) ? `Watched${status ? ` · ${status}` : ''}` : status}
                </Text>
              </>
            )}
          </View>
        </View>
      </View>
      {episode.overview ? (
        <Text variant="caption" tone="muted" numberOfLines={3} style={styles.overview}>
          {episode.overview}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  seasonButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  seasonTitle: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  seasonBadge: { alignSelf: 'center' },
  episode: {
    paddingVertical: 10,
    gap: 8,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pressed: { backgroundColor: colors.surface },
  focused: { borderColor: colors.focusRing },
  unavailable: { opacity: 0.55 },
  episodeTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  episodeText: { flex: 1, gap: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  overview: { lineHeight: 18 },
  playBadge: {
    position: 'absolute',
    right: 6,
    bottom: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(7,9,15,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
  progress: { position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 0 },
});
