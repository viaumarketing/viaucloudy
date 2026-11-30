import { useSession, useSessionStore, useSignOut } from '@viaucloudy/app-core';
import { useRouter } from 'expo-router';
import { LogOut, RefreshCw, Users } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { brand } from '../../lib/brand';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';

/**
 * Signed in, but the account has no active membership. The TV app follows the reader-app model (docs/APPS.md):
 * a neutral notice — no prices, no links or wording that point to buying — on every platform. "Check again"
 * reloads the account once the membership is active.
 */
export function NoPlanScreen() {
  const router = useRouter();
  const store = useSessionStore();
  const { me } = useSession();
  const signOut = useSignOut();
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    await store.refreshMe();
    setChecking(false);
  };

  return (
    <View style={styles.screen} testID="no-plan-screen">
      <Logo width={300} />
      <View style={styles.body}>
        <Text variant="display" align="center">
          Your membership isn’t active
        </Text>
        <Text variant="bodyLarge" tone="muted" align="center" style={{ marginTop: u(20), maxWidth: u(1100) }}>
          {`${me?.user.email ?? 'This account'} doesn’t have an active ${brand.name} membership right now, so there’s nothing to play on this TV. Once it’s active, choose Check again.`}
        </Text>
        <View style={styles.actions}>
          <Button label="Check again" icon={RefreshCw} variant="primary" size="lg" busy={checking} hasTVPreferredFocus onPress={() => void check()} />
          <Button label="Switch profile" icon={Users} size="lg" onPress={() => router.push('/profiles')} />
          <Button label="Sign out" icon={LogOut} size="lg" variant="ghost" busy={signOut.isPending} onPress={() => signOut.mutate()} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: safe.x + u(24), paddingVertical: safe.y + u(16), backgroundColor: colors.background },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: u(24), marginTop: u(56) },
});
