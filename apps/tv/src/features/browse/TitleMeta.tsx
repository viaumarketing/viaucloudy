import { formatMaturity, formatRuntime, formatTitleYears } from '@viaucloudy/app-core';
import type { TitleCard } from '@viaucloudy/contracts';
import { StyleSheet, View } from 'react-native';
import { Artwork } from '../../ui/Artwork';
import { Badge } from '../../ui/Badge';
import { Text } from '../../ui/Text';
import { u } from '../../ui/theme';

/** "2 Seasons" / "1h 52m". */
export function lengthLabel(title: Pick<TitleCard, 'type' | 'runtimeMinutes' | 'seasonCount'>): string {
  if (title.type === 'show') {
    const seasons = title.seasonCount ?? 0;
    return seasons > 0 ? `${seasons} ${seasons === 1 ? 'Season' : 'Seasons'}` : '';
  }
  return formatRuntime(title.runtimeMinutes);
}

/** Year · rating · length · genres, as one line of badges and text. */
export function TitleMeta({
  title,
  extra,
  genres = 3,
}: {
  title: Pick<TitleCard, 'type' | 'year' | 'maturityLevel' | 'contentRating' | 'runtimeMinutes' | 'seasonCount' | 'genres' | 'badge'>;
  extra?: string[];
  genres?: number;
}) {
  const parts = [
    formatTitleYears({ type: title.type, year: title.year }),
    lengthLabel(title),
    ...(extra ?? []),
    title.genres.slice(0, genres).join(', '),
  ].filter(Boolean);
  return (
    <View style={styles.row}>
      {title.badge ? <Badge label={title.badge} tone="brand" /> : null}
      <Badge label={formatMaturity(title.maturityLevel, title.contentRating)} />
      <Text variant="body" tone="muted" weight="medium" numberOfLines={1} style={{ flexShrink: 1 }}>
        {parts.join('  ·  ')}
      </Text>
    </View>
  );
}

/** The title's logo (transparent art) or, without one, its name set large. */
export function TitleLogo({
  title,
  logo,
  maxWidth = 620,
  maxHeight = 170,
  textVariant = 'hero',
}: {
  title: string;
  logo: string | null | undefined;
  maxWidth?: number;
  maxHeight?: number;
  textVariant?: 'hero' | 'display';
}) {
  if (logo) {
    return (
      <Artwork
        imageKey={logo}
        width={780}
        contentFit="contain"
        contentPosition="left"
        style={{ width: u(maxWidth), height: u(maxHeight), backgroundColor: 'transparent' }}
        transition={200}
      />
    );
  }
  return (
    <Text variant={textVariant} numberOfLines={2} style={{ maxWidth: u(maxWidth + 200) }} accessibilityRole="header">
      {title}
    </Text>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: u(14) },
});
