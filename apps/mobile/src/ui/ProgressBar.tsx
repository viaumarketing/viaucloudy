import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from './theme';

/** Watch progress (0..1) on cards and episodes. */
export function ProgressBar({
  value,
  label,
  style,
}: {
  value: number;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? 'Watched'}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={[styles.track, style]}
    >
      <View style={[styles.fill, { width: `${pct}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 3, borderRadius: 2, backgroundColor: colors.progressTrack, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.primary, borderRadius: 2 },
});
