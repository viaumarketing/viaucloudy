import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { colors, radii } from './theme';

/** Small label: "New Episodes", "4K", maturity ratings. */
export function Badge({
  label,
  tone = 'neutral',
  style,
}: {
  label: string;
  tone?: 'neutral' | 'highlight' | 'outline';
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.badge,
        tone === 'highlight' && styles.highlight,
        tone === 'outline' && styles.outline,
        style,
      ]}
    >
      <Text
        variant="caption"
        style={[styles.text, { color: tone === 'highlight' ? colors.onHighlight : colors.text }]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  highlight: { backgroundColor: colors.highlight },
  outline: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.borderStrong },
  text: { fontSize: 11, lineHeight: 14 },
});
