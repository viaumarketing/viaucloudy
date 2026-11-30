import { useSession, useSessionStore } from '@viaucloudy/app-core';
import { Stack, usePathname, useRootNavigationState, useRouter } from 'expo-router';
import { RefreshCw, Server } from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { gateRedirect } from '../../lib/gate';
import { displayHost } from '../../lib/serverAddress';
import { useServer } from '../../lib/server';
import { BackKeyBridge } from '../../tv/back';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import { Spinner } from '../../ui/States';
import { Text } from '../../ui/Text';
import { ToastProvider } from '../../ui/Toast';
import { colors, u } from '../../ui/theme';

/**
 * The navigator plus the session rules: every session or route change goes through `gateRedirect`; while the
 * stored session is restored the brand splash covers the screens; when the server cannot be reached the
 * viewer can retry or (without a server baked into the build) pick another server.
 */
export function SessionGate() {
  const session = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const target = gateRedirect(
    { status: session.status, needsProfile: session.needsProfile, isEntitled: session.isEntitled },
    pathname,
  );

  useEffect(() => {
    if (navigationReady && target) router.replace(target);
  }, [navigationReady, target, router]);

  return (
    <ToastProvider>
      <View style={styles.root}>
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          contentStyle: { backgroundColor: colors.background },
        }}
      />
      <BackKeyBridge />
      {session.status === 'loading' || (target && session.status !== 'error') ? <Splash /> : null}
      {session.status === 'error' ? <ConnectionProblem /> : null}
      </View>
    </ToastProvider>
  );
}

function Splash() {
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, styles.cover]} accessibilityLabel="Loading">
      <Logo width={420} />
      <View style={{ marginTop: u(56) }}>
        <Spinner />
      </View>
    </View>
  );
}

function ConnectionProblem() {
  const store = useSessionStore();
  const server = useServer();
  const url = server.state.status === 'ready' ? server.state.url : '';
  const fixed = server.state.status === 'ready' && server.state.fixed;
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, styles.cover]}>
      <Logo width={320} />
      <Text variant="display" align="center" style={{ marginTop: u(64) }}>
        Can’t reach your server
      </Text>
      <Text variant="bodyLarge" tone="muted" align="center" style={{ marginTop: u(16), maxWidth: u(1100) }}>
        {`${displayHost(url)} isn’t answering. Check that the TV is online and the media server is running.`}
      </Text>
      <View style={styles.actions}>
        <Button label="Try again" icon={RefreshCw} variant="primary" size="lg" hasTVPreferredFocus onPress={() => void store.bootstrap()} />
        {fixed ? null : <Button label="Change server" icon={Server} size="lg" onPress={() => void server.forget()} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center', padding: u(96) },
  cover: { backgroundColor: colors.background },
  actions: { flexDirection: 'row', gap: u(24), marginTop: u(56) },
});
