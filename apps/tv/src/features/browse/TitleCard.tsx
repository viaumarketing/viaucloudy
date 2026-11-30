import type { RowItem } from '@viaucloudy/contracts';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Focusable } from '../../tv/Focusable';
import { Artwork } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { ProgressBar } from '../../ui/ProgressBar';
import { Text } from '../../ui/Text';
import { card, colors, focus, u } from '../../ui/theme';
import { RANK_WIDTH } from './layout';

export interface TitleCardProps {
  item: RowItem;
  index: number;
  /** Top 10 rows: the rank numeral next to the card. */
  rank?: number;
  width?: number;
  onFocusItem?: (item: RowItem, index: number) => void;
  onPressItem: (item: RowItem) => void;
  onLongPressItem?: (item: RowItem) => void;
  hasTVPreferredFocus?: boolean;
  testID?: string;
}

/**
 * A 16:9 title card. The card art (`thumb`) carries the title; plain backdrops get the title written over a
 * shade. Continue Watching cards show their progress, and focus scales the card by `tv.focusScale`.
 */
export const TitleCard = memo(function TitleCard({
  item,
  index,
  rank,
  width = card.landscapeWidth,
  onFocusItem,
  onPressItem,
  onLongPressItem,
  hasTVPreferredFocus,
  testID,
}: TitleCardProps) {
  const height = (width / card.landscapeWidth) * card.landscapeHeight;
  const art = item.images.thumb ?? item.images.backdrop;
  const writeTitle = !item.images.thumb;
  const progress = item.continue?.progress ?? null;
  const label = [
    item.title,
    item.continue?.episodeLabel ?? null,
    progress ? `${Math.round(progress * 100)}% watched` : null,
    rank ? `number ${rank} in the Top 10` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const body = (
    <Focusable
      onPress={() => onPressItem(item)}
      onLongPress={onLongPressItem ? () => onLongPressItem(item) : undefined}
      onFocus={onFocusItem ? () => onFocusItem(item, index) : undefined}
      hasTVPreferredFocus={hasTVPreferredFocus}
      focusScale={focus.scale}
      radius={u(12)}
      accessibilityLabel={label}
      testID={testID}
      contentStyle={[styles.card, { width: u(width), height: u(height) }]}
    >
      <Artwork imageKey={art} width={500} style={StyleSheet.absoluteFill} fallbackLabel={item.title} />
      {writeTitle && art ? (
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.85)']} locations={[0.35, 1]} style={[StyleSheet.absoluteFill, styles.shade]}>
          <Text variant="title" weight="bold" numberOfLines={2} style={styles.writtenTitle}>
            {item.title}
          </Text>
        </LinearGradient>
      ) : null}
      {item.badge && !item.continue ? (
        <View style={styles.badge}>
          <Badge label={item.badge} tone="brand" />
        </View>
      ) : null}
      {progress != null && item.continue ? (
        <View style={styles.progressWrap}>
          <ProgressBar value={Math.max(progress, 0.02)} height={6} />
        </View>
      ) : null}
    </Focusable>
  );

  if (!rank) return body;
  return (
    <View style={styles.rankRow}>
      <View style={styles.rank} accessible={false}>
        <Text
          variant="hero"
          weight="displayHeavy"
          tone="highlight"
          style={{ fontSize: u(rank >= 10 ? 112 : 148), lineHeight: u(176), letterSpacing: u(rank >= 10 ? -10 : 0) }}
        >
          {rank}
        </Text>
      </View>
      {body}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: u(12),
    overflow: 'hidden',
    backgroundColor: colors.surfaceElevated,
  },
  shade: { justifyContent: 'flex-end', padding: u(16) },
  writtenTitle: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: u(6) },
  badge: { position: 'absolute', top: u(12), left: u(12) },
  progressWrap: { position: 'absolute', left: u(14), right: u(14), bottom: u(14) },
  rankRow: { flexDirection: 'row', alignItems: 'center' },
  rank: { width: u(RANK_WIDTH), alignItems: 'flex-end', paddingRight: u(8) },
});
