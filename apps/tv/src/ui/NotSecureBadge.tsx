import { LockOpen } from 'lucide-react-native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { isInsecureServerUrl } from '../lib/serverAddress';
import { useServer } from '../lib/server';
import { Icon } from './Icon';
import { Text } from './Text';
import { colors, u } from './theme';

/**
 * "Not secure": the TV talks to its server over plain http on a public address (see `isInsecureServerUrl`), so the
 * password and the session could be read on the way. Renders nothing for https or a server on the home network.
 */
export function NotSecureBadge({ style }: { style?: StyleProp<ViewStyle> }) {
  const server = useServer();
  const url = server.state.status === 'ready' ? server.state.url : '';
  if (!isInsecureServerUrl(url)) return null;
  return (
    <View
      style={[styles.badge, style]}
      accessible
      accessibilityLabel="Not secure: this server does not use https, so your password and session are sent unencrypted."
      testID="not-secure"
    >
      <Icon icon={LockOpen} size={24} color={colors.danger} />
      <Text variant="body" tone="danger" weight="bold">
        Not secure: this server doesn’t use https
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(10),
    alignSelf: 'flex-start',
    paddingHorizontal: u(16),
    paddingVertical: u(6),
    borderRadius: u(10),
    borderWidth: u(2),
    borderColor: colors.danger,
  },
});
