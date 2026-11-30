import { useApi } from '@viaucloudy/app-core';
import { Image, type ImageContentFit, type ImageContentPosition } from 'expo-image';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { colors, u } from './theme';

/** Snapped server widths (docs/API.md, Images). */
export type ImageWidth = 92 | 154 | 185 | 342 | 500 | 780 | 1280 | 1920;

export interface ArtworkProps {
  imageKey: string | null | undefined;
  width: ImageWidth;
  style?: StyleProp<ViewStyle>;
  contentFit?: ImageContentFit;
  contentPosition?: ImageContentPosition;
  /** Shown on the placeholder when there is no artwork. */
  fallbackLabel?: string;
  /** Fade-in duration (ms). */
  transition?: number;
  priority?: 'low' | 'normal' | 'high';
}

/**
 * Server artwork (`GET /api/v1/images/{key}?w=`), cached on disk by expo-image. Without a key it renders a
 * titled placeholder so a card never shows a blank hole.
 */
export function Artwork({
  imageKey,
  width,
  style,
  contentFit = 'cover',
  contentPosition,
  fallbackLabel,
  transition = 180,
  priority = 'normal',
}: ArtworkProps) {
  const api = useApi();
  const uri = api.image(imageKey, width);
  return (
    <View style={[styles.frame, style]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit={contentFit}
          contentPosition={contentPosition}
          transition={transition}
          cachePolicy="memory-disk"
          recyclingKey={uri}
          priority={priority}
        />
      ) : fallbackLabel ? (
        <View style={styles.fallback}>
          <Text variant="title" tone="muted" align="center" numberOfLines={3}>
            {fallbackLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: colors.surfaceElevated,
    overflow: 'hidden',
  },
  fallback: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: u(16),
  },
});
