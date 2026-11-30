import { useApi } from '@viaucloudy/app-core';
import { Image, type ImageContentFit } from 'expo-image';
import { PixelRatio, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { colors, radii } from './theme';

/** Widths the image endpoint serves (it snaps others): pick the smallest that is sharp enough. */
const WIDTHS = [92, 154, 185, 342, 500, 780, 1280, 1920] as const;

export function imageWidthFor(displayWidth: number, pixelRatio = PixelRatio.get()): number {
  const needed = displayWidth * Math.min(pixelRatio, 3);
  return WIDTHS.find((w) => w >= needed) ?? 1920;
}

export interface ArtworkProps {
  imageKey: string | null | undefined;
  /** Rendered width (dp), used to pick the image size. */
  width: number;
  aspectRatio: number;
  /** Text shown when there is no artwork (the title). */
  fallbackLabel?: string;
  contentFit?: ImageContentFit;
  rounded?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Decorative by default: cards carry their own accessible label. */
  accessibilityLabel?: string;
  priority?: 'low' | 'normal' | 'high';
}

/** Server artwork (posters, backdrops, stills, headshots) with a quiet placeholder and title fallback. */
export function Artwork({
  imageKey,
  width,
  aspectRatio,
  fallbackLabel,
  contentFit = 'cover',
  rounded = true,
  style,
  accessibilityLabel,
  priority = 'normal',
}: ArtworkProps) {
  const api = useApi();
  const uri = imageKey ? api.image(imageKey, imageWidthFor(width)) : null;
  return (
    <View
      style={[styles.frame, { width, aspectRatio }, rounded && styles.rounded, style]}
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit={contentFit}
          transition={180}
          cachePolicy="memory-disk"
          recyclingKey={uri}
          priority={priority}
          accessible={false}
        />
      ) : fallbackLabel ? (
        <View style={styles.fallback}>
          <Text variant="label" align="center" numberOfLines={3} tone="muted">
            {fallbackLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { backgroundColor: colors.surfaceElevated, overflow: 'hidden' },
  rounded: { borderRadius: radii.md },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 8 },
});
