import { useSession, useSessionStore, useSignOut, useSystemInfo } from '@viaucloudy/app-core';
import { LogOut, RefreshCw, UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { brand } from '../lib/brand';
import { useAppLayout } from '../lib/layout';
import { Button } from '../ui/Button';
import { Logo } from '../ui/Logo';
import { Text } from '../ui/Text';
import { colors, radii } from '../ui/theme';

/**
 * Signed in, but the account has no active membership. Reader-app model: no prices, plans, purchase buttons
 * or links to buy — just a neutral notice, a way to check again and to sign out.
 */
export default function NoMembershipScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const { user } = useSession();
  const session = useSessionStore();
  const signOut = useSignOut();
  const info = useSystemInfo();
  const [checking, setChecking] = useState(false);
  const serverName = info.data?.name ?? brand.name;

  const checkAgain = async () => {
    setChecking(true);
    try {
      await session.refreshMe();
    } finally {
      setChecking(false);
    }
  };

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[
        styles.scroll,
        { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, paddingHorizontal: layout.gutter },
      ]}
    >
      <View style={[styles.column, { maxWidth: layout.contentMaxWidth }]}>
        <Logo height={32} />
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <UserRound size={28} color={colors.textMuted} />
          </View>
          <Text variant="title" align="center" accessibilityRole="header">
            Your account has no active membership
          </Text>
          <Text tone="muted" align="center">
            {user?.email ? `${user.email} is signed in, but` : 'You are signed in, but'} there is nothing to
            watch on this account right now. If you think this is a mistake, contact the person who runs{' '}
            {serverName}.
          </Text>
          <View style={styles.actions}>
            <Button
              label="Check again"
              icon={RefreshCw}
              variant="secondary"
              loading={checking}
              onPress={() => void checkAgain()}
              block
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
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  column: { width: '100%', gap: 28, alignItems: 'center' },
  card: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: 14,
    padding: 28,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { alignSelf: 'stretch', gap: 8, marginTop: 8 },
});
