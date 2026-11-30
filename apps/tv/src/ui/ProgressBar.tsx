import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, u } from './theme';

/** Watch progress (0..1). */
export function ProgressBar({ value, height = 6, style }: { value: number; height?: number; style?: StyleProp<ViewStyle> }) {
  const percent = Math.min(100, Math.max(0, value * 100));
  return (
    <View
      style={[styles.track, { height: u(height), borderRadius: u(height / 2) }, style]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}
    >
      <View style={[styles.fill, { width: `${percent}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { backgroundColor: colors.progressTrack, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.primary },
});
