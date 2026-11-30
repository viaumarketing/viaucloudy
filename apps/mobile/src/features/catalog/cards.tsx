import { formatQuality, formatRuntime } from '@viaucloudy/app-core';
import type { RowItem, TitleCard } from '@viaucloudy/contracts';
import { router } from 'expo-router';
import { Info, Play } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { routes } from '../../lib/routes';
import { Artwork } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { IconButton } from '../../ui/IconButton';
import { ProgressBar } from '../../ui/ProgressBar';
import { Text } from '../../ui/Text';
import { colors, fonts, radii } from '../../ui/theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

export function cardLabel(card: TitleCard): string {
  const parts = [card.title];
  if (card.year) parts.push(String(card.year));
  parts.push(card.type === 'show' ? 'Series' : 'Film');
  if (card.badge) parts.push(card.badge);
  return parts.join(', ');
}

const pressStyle = (state: PressableStateCallbackType) => {
  const { pressed, focused } = state as WebPressState;
  return [styles.pressable, pressed && styles.pressed, focused && styles.focused];
};

/**
 * The focus ring is a 2 pt border drawn just outside the card (negative margin): a card that lays out `width` wide
 * is `width + 4` wide itself, so its artwork keeps `width` and grids / rows stay evenly spaced.
 */
const RING = 2;
const ringWidth = (width: number) => ({ width: width + RING * 2 });

/** 2:3 poster card → title details. */
export const PosterCard = memo(function PosterCard({
  card,
  width,
  onPress,
}: {
  card: TitleCard;
  width: number;
  onPress?: () => void;
}) {
  const progress = card.userState?.progress ?? null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={cardLabel(card)}
      accessibilityHint="Opens the details"
      onPress={onPress ?? (() => router.push(routes.title(card.id)))}
      style={(state) => [pressStyle(state), ringWidth(width)]}
    >
      <Artwork imageKey={card.images.poster} width={width} aspectRatio={2 / 3} fallbackLabel={card.title} />
      {card.badge ? (
        <View style={styles.badge}>
          <Badge label={card.badge} tone="highlight" />
        </View>
      ) : null}
      {progress != null && progress > 0 && progress < 1 ? (
        <ProgressBar value={progress} style={styles.posterProgress} />
      ) : null}
    </Pressable>
  );
});

/** Top 10: a large outlined rank next to the poster. */
export const Top10Card = memo(function Top10Card({ item, width }: { item: RowItem; width: number }) {
  const rank = item.rank ?? 0;
  const posterWidth = Math.round(width * 0.62);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Number ${rank}: ${cardLabel(item)}`}
      accessibilityHint="Opens the details"
      onPress={() => router.push(routes.title(item.id))}
      style={(state) => [pressStyle(state), styles.top10, ringWidth(width)]}
    >
      <Text
        style={[styles.rank, { fontSize: posterWidth * 0.95, lineHeight: posterWidth * 1.05 }]}
        accessible={false}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {rank}
      </Text>
      <Artwork
        imageKey={item.images.poster}
        width={posterWidth}
        aspectRatio={2 / 3}
        fallbackLabel={item.title}
        style={styles.top10Poster}
      />
    </Pressable>
  );
});

/** Continue Watching: 16:9 art, progress, the episode to resume and a details button. */
export const ContinueCard = memo(function ContinueCard({
  item,
  width,
  from,
}: {
  item: RowItem;
  width: number;
  from: string;
}) {
  const info = item.continue;
  const subtitle = info?.episodeLabel ?? (item.runtimeMinutes ? formatRuntime(item.runtimeMinutes) : null);
  const remaining =
    info && info.durationMs > 0 ? Math.max(0, Math.round((info.durationMs - info.positionMs) / 60000)) : null;
  const play = () =>
    router.push(
      routes.watch(item.id, {
        episodeId: info?.episodeId ?? null,
        t: info && info.progress > 0 ? info.positionMs / 1000 : null,
        from,
      }),
    );
  return (
    <View style={[styles.continueCard, { width }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Resume ${item.title}${info?.episodeLabel ? `, ${info.episodeLabel}` : ''}`}
        onPress={play}
        style={pressStyle}
      >
        <Artwork
          imageKey={item.images.thumb ?? item.images.backdrop}
          width={width}
          aspectRatio={16 / 9}
          fallbackLabel={item.title}
          rounded={false}
          style={styles.continueArt}
        />
        <View style={styles.playOverlay} pointerEvents="none">
          <View style={styles.playCircle}>
            <Play size={20} color={colors.text} fill={colors.text} />
          </View>
        </View>
        <ProgressBar value={info?.progress ?? 0} style={styles.continueProgress} />
      </Pressable>
      <View style={styles.continueMeta}>
        <View style={styles.continueText}>
          <Text variant="caption" numberOfLines={1} style={styles.continueTitle}>
            {item.title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {subtitle ?? ''}
            {remaining != null && remaining > 0 ? `${subtitle ? ' · ' : ''}${remaining} min left` : ''}
          </Text>
        </View>
        <IconButton
          icon={Info}
          label={`Details for ${item.title}`}
          size={20}
          color={colors.textMuted}
          onPress={() => router.push(routes.title(item.id))}
        />
      </View>
    </View>
  );
});

/** "2021 · 13+ · 1h 52m · 4K" style metadata line. */
export function metaLine(parts: Array<string | number | null | undefined | false>): string {
  return parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '').join(' · ');
}

export function qualityLabel(qualities: readonly string[]): string | null {
  if (qualities.includes('2160p')) return formatQuality('2160p');
  if (qualities.includes('1080p') || qualities.includes('720p')) return 'HD';
  return null;
}

const styles = StyleSheet.create({
  pressable: { borderRadius: radii.md + RING, borderWidth: RING, borderColor: 'transparent', margin: -RING },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  focused: { borderColor: colors.focusRing },
  badge: { position: 'absolute', top: 6, left: 6 },
  posterProgress: { position: 'absolute', left: 6, right: 6, bottom: 6 },
  top10: { flexDirection: 'row', alignItems: 'flex-end' },
  rank: {
    flex: 1,
    fontFamily: fonts.displayHeavy,
    color: colors.background,
    textAlign: 'right',
    marginRight: -8,
    textShadowColor: colors.textMuted,
    textShadowRadius: 2,
    textShadowOffset: { width: 0, height: 0 },
    zIndex: 0,
  },
  top10Poster: { zIndex: 1 },
  // No `overflow: 'hidden'`: it would clip the focus ring the Pressable draws just outside the artwork. The art
  // rounds its own top corners and the background follows `borderRadius` without clipping.
  continueCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
  },
  continueArt: { borderTopLeftRadius: radii.md, borderTopRightRadius: radii.md },
  playOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(7,9,15,0.55)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
  },
  continueProgress: { borderRadius: 0 },
  continueMeta: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10 },
  continueText: { flex: 1, paddingVertical: 6 },
  continueTitle: { color: colors.text, fontFamily: fonts.semibold },
});
