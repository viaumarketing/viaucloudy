import { formatRuntime, isEpisodeWatched } from '@viaucloudy/app-core';
import type { Episode } from '@viaucloudy/contracts';
import { Check } from 'lucide-react-native';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Focusable } from '../../tv/Focusable';
import { Artwork } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { Icon } from '../../ui/Icon';
import { ProgressBar } from '../../ui/ProgressBar';
import { Text } from '../../ui/Text';
import { colors, u } from '../../ui/theme';
import { episodeComingLabel } from './comingSoon';

export const EPISODE_WIDTH = 440;
const STILL_HEIGHT = Math.round((EPISODE_WIDTH * 9) / 16);

/**
 * An episode: still, number and name, runtime, synopsis and progress; unavailable episodes say so (scheduled ones
 * with their release date, "Coming December 12"). Episodes watched before carry a "Watched" mark (also while being
 * watched again). Unavailable episodes stay focusable but do nothing on Select.
 */
export const EpisodeCard = memo(function EpisodeCard({
  episode,
  index,
  current,
  onPress,
  onFocus,
  hasTVPreferredFocus,
  focusRef,
}: {
  episode: Episode;
  index: number;
  /** The episode Play would start. */
  current: boolean;
  onPress: (episode: Episode) => void;
  onFocus: (episode: Episode, index: number) => void;
  hasTVPreferredFocus?: boolean;
  /** Receives the card's view (the "Episodes" button moves focus to it). */
  focusRef?: (node: unknown) => void;
}) {
  const runtime = formatRuntime(episode.runtimeMinutes);
  const watched = isEpisodeWatched(episode);
  const coming = episodeComingLabel(episode);
  const airDate = !episode.available && episode.airDate ? formatAirDate(episode.airDate) : null;
  const unavailableLabel = coming ?? (airDate ? `Coming ${airDate}` : 'Coming soon');
  return (
    <Focusable
      onPress={episode.available ? () => onPress(episode) : undefined}
      onFocus={() => onFocus(episode, index)}
      hasTVPreferredFocus={hasTVPreferredFocus}
      ref={focusRef}
      focusScale={1.06}
      radius={u(14)}
      accessibilityLabel={`Episode ${episode.episodeNumber}, ${episode.name}${runtime ? `, ${runtime}` : ''}${watched ? ', watched' : ''}${episode.available ? '' : coming ? `, ${coming}` : ', not available yet'}`}
      accessibilityState={{ disabled: !episode.available }}
      testID={`episode-${episode.seasonNumber}-${episode.episodeNumber}`}
      contentStyle={({ focused }) => [styles.card, { backgroundColor: focused ? colors.surfaceHover : colors.surface }]}
    >
      <View style={styles.still}>
        <Artwork imageKey={episode.still} width={500} style={StyleSheet.absoluteFill} fallbackLabel={`Episode ${episode.episodeNumber}`} />
        {!episode.available ? (
          <View style={[styles.unavailable, coming ? styles.coming : null]}>
            <Badge label={unavailableLabel} tone={coming ? 'brand' : 'glass'} />
          </View>
        ) : null}
        {current && episode.available ? (
          <View style={styles.badge}>
            <Badge label={episode.progress ? 'Continue' : 'Up next'} tone="brand" />
          </View>
        ) : null}
        {watched ? (
          <View style={styles.watched} testID={`episode-watched-${episode.seasonNumber}-${episode.episodeNumber}`}>
            <Icon icon={Check} size={24} color={colors.success} />
            <Text variant="caption" weight="bold" style={styles.watchedLabel}>
              Watched
            </Text>
          </View>
        ) : null}
        {episode.completed ? (
          <ProgressBar value={1} height={6} style={styles.progress} />
        ) : episode.progress != null && episode.progress > 0 ? (
          <ProgressBar value={episode.progress} height={6} style={styles.progress} />
        ) : null}
      </View>
      <View style={styles.text}>
        <View style={styles.titleRow}>
          <Text variant="title" weight="bold" numberOfLines={1} style={{ flex: 1 }}>
            {`${episode.episodeNumber}. ${episode.name}`}
          </Text>
          {runtime ? (
            <Text variant="caption" tone="muted">
              {runtime}
            </Text>
          ) : null}
        </View>
        <Text variant="body" tone="muted" numberOfLines={2} style={{ fontSize: u(23), lineHeight: u(32) }}>
          {episode.overview ?? ' '}
        </Text>
      </View>
    </Focusable>
  );
});

function formatAirDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString('en', { month: 'short', day: 'numeric' });
}

const styles = StyleSheet.create({
  card: { width: u(EPISODE_WIDTH), borderRadius: u(14), overflow: 'hidden' },
  still: { width: u(EPISODE_WIDTH), height: u(STILL_HEIGHT), backgroundColor: colors.surfaceElevated },
  unavailable: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,9,15,0.6)', alignItems: 'center', justifyContent: 'center' },
  /** Announced, not missing: a lighter veil than an unavailable episode's. */
  coming: { backgroundColor: 'rgba(7,9,15,0.35)' },
  badge: { position: 'absolute', top: u(14), left: u(14) },
  watched: {
    position: 'absolute',
    top: u(14),
    right: u(14),
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(6),
    paddingLeft: u(8),
    paddingRight: u(12),
    paddingVertical: u(4),
    borderRadius: u(8),
    backgroundColor: 'rgba(7,9,15,0.82)',
  },
  watchedLabel: { fontSize: u(20), lineHeight: u(26), color: colors.success },
  progress: { position: 'absolute', left: u(16), right: u(16), bottom: u(14) },
  text: { padding: u(20), gap: u(8), height: u(144) },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: u(12) },
});
