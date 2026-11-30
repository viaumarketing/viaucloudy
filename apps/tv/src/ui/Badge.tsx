import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { colors, u } from './theme';

type BadgeTone = 'outline' | 'brand' | 'highlight' | 'glass';

/** Small labels: maturity rating (outline), "4K" / "HD" (glass), "New Episodes" (brand), "Top 10" (highlight). */
export function Badge({ label, tone = 'outline' }: { label: string; tone?: BadgeTone }) {
  return (
    <View
      style={[
        styles.base,
        tone === 'outline' && styles.outline,
        tone === 'brand' && { backgroundColor: colors.primaryFill },
        tone === 'highlight' && { backgroundColor: colors.highlight },
        tone === 'glass' && { backgroundColor: 'rgba(255,255,255,0.14)' },
      ]}
    >
      <Text
        variant="caption"
        weight="bold"
        tone={tone === 'highlight' ? 'onLight' : 'default'}
        style={{ fontSize: u(20), lineHeight: u(26), letterSpacing: u(0.5) }}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    paddingHorizontal: u(10),
    paddingVertical: u(2),
    borderRadius: u(6),
    alignSelf: 'flex-start',
  },
  outline: {
    borderWidth: u(2),
    borderColor: colors.borderStrong,
  },
});
