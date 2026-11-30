import { useApi } from '@viaucloudy/app-core';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { initialOf } from '../lib/format';
import { Text } from './Text';
import { colors, gradients, u } from './theme';

/** A profile avatar (the server's SVG set), with the name's initial on the brand gradient as fallback. */
export function Avatar({ url, name, size = 160, radius }: { url?: string | null; name: string; size?: number; radius?: number }) {
  const api = useApi();
  const r = u(radius ?? size * 0.18);
  return (
    <View style={{ width: u(size), height: u(size), borderRadius: r, overflow: 'hidden', backgroundColor: colors.surfaceElevated }}>
      <LinearGradient
        colors={[...gradients.brandFillStops]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, styles.center]}
      >
        <Text variant="display" style={{ fontSize: u(size * 0.42), lineHeight: u(size * 0.5) }}>
          {initialOf(name)}
        </Text>
      </LinearGradient>
      {url ? (
        <Image source={{ uri: api.absolute(url) }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
