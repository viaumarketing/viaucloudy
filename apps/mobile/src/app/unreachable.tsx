import { useSessionStore, useSignOut } from '@viaucloudy/app-core';
import { CloudOff, LogOut, RefreshCw } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLayout } from '../lib/layout';
import { useServer } from '../lib/server';
import { displayHost } from '../lib/serverAddress';
import { Button } from '../ui/Button';
import { Text } from '../ui/Text';
import { colors } from '../ui/theme';

/** The saved session could not be restored because the server did not answer (tokens are kept). */
export default function UnreachableScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const session = useSessionStore();
  const signOut = useSignOut();
  const { state } = useServer();
  const [retrying, setRetrying] = useState(false);
  const host = state.status === 'ready' ? displayHost(state.url) : '';

  const retry = async () => {
    setRetrying(true);
    try {
      await session.bootstrap();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, paddingHorizontal: layout.gutter },
      ]}
    >
      <View style={[styles.column, { maxWidth: layout.contentMaxWidth }]}>
        <View style={styles.iconWrap}>
          <CloudOff size={30} color={colors.textMuted} />
        </View>
        <Text variant="title" align="center" accessibilityRole="header">
          Can’t reach your server
        </Text>
        <Text tone="muted" align="center">
          {host ? `${host} isn’t answering. ` : ''}Check your internet connection, or try again in a moment if
          the server is restarting.
        </Text>
        <Button
          label="Try again"
          icon={RefreshCw}
          loading={retrying}
          onPress={() => void retry()}
          block
          size="lg"
        />
        <Button
          label="Sign out"
          icon={LogOut}
          variant="ghost"
          loading={signOut.isPending}
          onPress={() => signOut.mutate()}
          block
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  column: { width: '100%', alignItems: 'center', gap: 14 },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
});
