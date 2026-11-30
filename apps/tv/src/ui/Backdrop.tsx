import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { Artwork } from './Artwork';
import { colors, gradients } from './theme';

/**
 * Full-bleed title art behind a screen: the backdrop to the right, faded into the background on the left
 * (where the text sits) and at the bottom (where rows scroll), so white text stays legible over any artwork.
 */
export function Backdrop({ imageKey, dim = 0 }: { imageKey: string | null | undefined; dim?: number }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Artwork imageKey={imageKey} width={1920} style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]} transition={320} priority="high" />
      <LinearGradient
        colors={['rgba(7,9,15,0.96)', 'rgba(7,9,15,0.72)', 'rgba(7,9,15,0.15)', 'rgba(7,9,15,0)']}
        locations={[0, 0.32, 0.62, 0.8]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={[...gradients.heroFadeStops]}
        locations={[0.35, 0.68, 1]}
        style={StyleSheet.absoluteFill}
      />
      {dim > 0 ? <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(7,9,15,${dim})` }]} /> : null}
    </View>
  );
}
