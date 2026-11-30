import { useApi, useSetInMyList } from '@viaucloudy/app-core';
import type { Billboard as BillboardData } from '@viaucloudy/contracts';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Check, Info, Play, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Artwork, imageWidthFor } from '../../ui/Artwork';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Skeleton';
import { Text } from '../../ui/Text';
import { colors, heroFade } from '../../ui/theme';

/**
 * The featured title at the top of Home: poster-shaped art on phones, wide backdrop on tablets, with the title
 * logo, genres and Play / My List / Info.
 */
export function Billboard({ billboard, from }: { billboard: BillboardData; from: string }) {
  const layout = useAppLayout();
  const api = useApi();
  const myList = useSetInMyList();
  const inMyList = billboard.userState?.inMyList ?? false;
  const wide = layout.isTablet || layout.isLandscape;
  const heroWidth = layout.width;
  const heroHeight = wide
    ? Math.min(layout.height * 0.7, heroWidth * 0.5625)
    : Math.min(heroWidth * 1.3, layout.height * 0.68);
  // The backdrop carries no title text (posters often do), so the logo on top never doubles it.
  const artKey = billboard.images.backdrop ?? billboard.images.thumb ?? billboard.images.poster;
  const logoUri = billboard.images.logo ? api.image(billboard.images.logo, imageWidthFor(280)) : null;
  const myListLabel = inMyList
    ? `Remove ${billboard.title} from My List`
    : `Add ${billboard.title} to My List`;
  const toggleMyList = () => myList.mutate({ titleId: billboard.id, inMyList: !inMyList });
  const openDetails = () => router.push(routes.title(billboard.id));
  const play = () =>
    router.push(
      routes.watch(billboard.id, {
        episodeId: billboard.playTarget.episodeId,
        t: billboard.playTarget.positionMs / 1000,
        from,
      }),
    );

  return (
    <View style={{ height: heroHeight, marginBottom: 20 }}>
      <Artwork
        imageKey={artKey}
        width={heroWidth}
        aspectRatio={heroWidth / heroHeight}
        rounded={false}
        priority="high"
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient colors={[...heroFade]} locations={[0.35, 0.7, 1]} style={StyleSheet.absoluteFill} />
      {wide ? (
        <LinearGradient
          colors={['rgba(7,9,15,0.85)', 'rgba(7,9,15,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.7, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        style={[
          styles.content,
          { paddingHorizontal: layout.gutter },
          wide ? styles.contentWide : styles.contentCentered,
          wide && { maxWidth: Math.max(420, layout.width * 0.45) },
        ]}
      >
        {logoUri ? (
          <Image
            source={{ uri: logoUri }}
            style={[styles.logo, wide && styles.logoWide]}
            contentFit="contain"
            contentPosition={wide ? 'left' : 'center'}
            accessibilityLabel={billboard.title}
            accessible
            accessibilityRole="header"
          />
        ) : (
          <Text variant="hero" align={wide ? 'left' : 'center'} numberOfLines={2}>
            {billboard.title}
          </Text>
        )}
        <Text variant="label" tone="muted" align={wide ? 'left' : 'center'} numberOfLines={1}>
          {billboard.genres.slice(0, 3).join(' • ')}
        </Text>
        {wide && billboard.overview ? (
          <Text tone="muted" numberOfLines={3}>
            {billboard.overview}
          </Text>
        ) : null}
        {wide ? (
          <View style={styles.actions}>
            <Button
              label={billboard.playTarget.label}
              icon={Play}
              variant="light"
              onPress={play}
              style={styles.playButton}
            />
            <Button
              label="My List"
              icon={inMyList ? Check : Plus}
              variant="secondary"
              accessibilityState={{ checked: inMyList }}
              accessibilityLabel={myListLabel}
              onPress={toggleMyList}
            />
            <Button
              label="Info"
              icon={Info}
              variant="secondary"
              accessibilityLabel={`More about ${billboard.title}`}
              onPress={openDetails}
            />
          </View>
        ) : (
          <View style={styles.phoneActions}>
            <StackedAction
              icon={inMyList ? Check : Plus}
              label="My List"
              accessibilityLabel={myListLabel}
              onPress={toggleMyList}
            />
            <Button
              label={billboard.playTarget.label}
              icon={Play}
              variant="light"
              onPress={play}
              style={styles.playButton}
            />
            <StackedAction
              icon={Info}
              label="Info"
              accessibilityLabel={`More about ${billboard.title}`}
              onPress={openDetails}
            />
          </View>
        )}
      </View>
    </View>
  );
}

/** Icon above a short label (the phone billboard's side actions). */
function StackedAction({
  icon: Icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: typeof Info;
  label: string;
  accessibilityLabel: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.stacked, pressed && { opacity: 0.7 }]}
    >
      <Icon size={24} color={colors.text} />
      <Text variant="caption" style={{ color: colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function BillboardSkeleton() {
  const layout = useAppLayout();
  const wide = layout.isTablet || layout.isLandscape;
  const height = wide
    ? Math.min(layout.height * 0.7, layout.width * 0.5625)
    : Math.min(layout.width * 1.3, layout.height * 0.68);
  return (
    <View style={{ height, marginBottom: 20, justifyContent: 'flex-end', padding: layout.gutter, gap: 12 }}>
      <Skeleton style={{ ...StyleSheet.absoluteFill, borderRadius: 0, opacity: 0.4 }} />
      <Skeleton style={{ width: '60%', height: 48, alignSelf: wide ? 'flex-start' : 'center' }} />
      <Skeleton style={{ width: 260, height: 44, alignSelf: wide ? 'flex-start' : 'center' }} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 10, paddingBottom: 4 },
  contentCentered: { alignItems: 'center' },
  contentWide: { alignItems: 'flex-start', bottom: '8%' },
  logo: { width: 260, height: 96 },
  logoWide: { width: 340, height: 120 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6, flexWrap: 'wrap' },
  phoneActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    marginTop: 6,
    paddingHorizontal: 12,
  },
  stacked: { width: 64, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 2 },
  playButton: { minWidth: 140 },
});
