import { LockOpen } from 'lucide-react-native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { colors, radii } from './theme';

/**
 * "Not secure": the app talks to its server over plain http on a public address (see `isInsecureServerUrl`), so
 * the password and the session could be read on the way. Shown next to the server address on sign-in and in
 * Settings.
 */
export function NotSecureBadge({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View
      style={[styles.badge, style]}
      accessible
      accessibilityLabel="Not secure: this server does not use https, so your password and session are sent unencrypted."
      testID="not-secure"
    >
      <LockOpen size={12} color={colors.danger} />
      <Text variant="caption" tone="danger" style={styles.text} numberOfLines={1}>
        Not secure
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  text: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
});
