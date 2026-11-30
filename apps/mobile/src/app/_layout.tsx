import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import {
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { useSession } from '@viaucloudy/app-core';
import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import { DarkTheme, Stack, ThemeProvider, useGlobalSearchParams, usePathname, router } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ClientProvider } from '../lib/client';
import { isTabletDevice } from '../lib/identity';
import { followLink, isContentPath, withQuery } from '../lib/routes';
import { ServerProvider, useServer } from '../lib/server';
import { SettingsProvider } from '../lib/settings';
import { Logo } from '../ui/Logo';
import { colors } from '../ui/theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
SplashScreen.setOptions({ fade: true, duration: 250 });

const navigationTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.background,
    primary: colors.primary,
    text: colors.text,
    border: colors.border,
    notification: colors.danger,
  },
};

const screenOptions = {
  headerShown: false,
  contentStyle: { backgroundColor: colors.background },
  animation: 'fade',
} as const;

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
    // Phones use a portrait UI (the player turns landscape); tablets follow the device.
    if (Platform.OS !== 'web' && !isTabletDevice()) {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined);
    }
  }, []);

  return (
    <SafeAreaProvider style={{ backgroundColor: colors.background }}>
      <ThemeProvider value={navigationTheme}>
        <ServerProvider>
          <SettingsProvider>
            <ServerGate fontsReady={fontsLoaded || !!fontError} />
          </SettingsProvider>
        </ServerProvider>
        <StatusBar style="light" />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

/** No server yet → the "Server address" screen; otherwise the app for that server (one client per server). */
function ServerGate({ fontsReady }: { fontsReady: boolean }) {
  const { state } = useServer();

  useEffect(() => {
    if (fontsReady && state.status === 'unset') void SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsReady, state.status]);

  // Mount the navigator only once it is known which screens exist, so a link the app was opened with is not
  // redirected away while the saved server is being read.
  if (state.status === 'loading' || !fontsReady) return <BootScreen />;
  if (state.status === 'ready') {
    return (
      <ClientProvider key={state.url} serverUrl={state.url}>
        <AppStack fontsReady={fontsReady} />
      </ClientProvider>
    );
  }
  // Every other route needs a server (and a session): unreachable until one is chosen.
  return (
    <Stack screenOptions={screenOptions}>
      <Stack.Screen name="server" />
      <Stack.Protected guard={false}>
        {SERVER_SCREENS.map((name) => (
          <Stack.Screen key={name} name={name} />
        ))}
      </Stack.Protected>
    </Stack>
  );
}

const SERVER_SCREENS = [
  '(tabs)',
  'title/[id]',
  'person/[id]',
  'watch/[titleId]',
  'settings/index',
  'settings/devices',
  'settings/about',
  'profiles',
  'no-membership',
  'unreachable',
  'sign-in',
] as const;

/**
 * Which screens exist depends on the session (expo-router guards): signed out → sign in; no membership → a
 * neutral notice (no purchase flow in the app); no profile → "Who's watching?"; else the app.
 */
function AppStack({ fontsReady }: { fontsReady: boolean }) {
  const session = useSession();
  const { state: server, consumeJustChosen, changing } = useServer();
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const requestedPath = useRef<string | null>(isContentPath(pathname) ? withQuery(pathname, params) : null);

  // The link the app was opened with (the router's pathname is not settled before the navigator mounts).
  useEffect(() => {
    let alive = true;
    void Linking.getInitialURL()
      .then((url) => {
        if (!alive || !url || requestedPath.current) return;
        const { path, queryParams } = Linking.parse(url);
        const query = Object.entries(queryParams ?? {})
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
          .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
          .join('&');
        const target = `/${(path ?? '').replace(/^\/+/, '')}${query ? `?${query}` : ''}`;
        if (isContentPath(target)) requestedPath.current = target;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const signedIn = session.status === 'signedIn';
  const entitled = signedIn && session.isEntitled;
  const watching = entitled && !!session.profile;
  const settled = session.status !== 'loading';

  useEffect(() => {
    if (fontsReady && settled) void SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsReady, settled]);

  // A server was just chosen on the "Server address" screen: continue to sign in.
  useEffect(() => {
    if (!settled) return;
    if (consumeJustChosen()) setTimeout(() => router.replace('/sign-in'), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  // A link opened while signed out / without a profile / while the session was being restored: continue to it
  // once it is allowed. The profile picker first goes to Home (so the link opens on top of it and "back" leads
  // Home); opening it from the picker would be replaced by that navigation.
  useEffect(() => {
    const step = followLink(requestedPath.current, { watching, pathname });
    if (step === 'wait') return;
    requestedPath.current = null;
    if (step !== 'drop') setTimeout(() => router.push(step.open), 0);
  }, [watching, pathname]);

  // The session is being restored (the splash screen stays up on devices).
  if (!settled) return <BootScreen />;

  return (
    <Stack screenOptions={screenOptions}>
      <Stack.Protected guard={watching}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="title/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="person/[id]" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen
          name="watch/[titleId]"
          options={{
            presentation: 'fullScreenModal',
            animation: 'fade',
            contentStyle: { backgroundColor: '#000' },
          }}
        />
        <Stack.Screen name="settings/index" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="settings/devices" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="settings/about" options={{ animation: 'slide_from_right' }} />
      </Stack.Protected>
      <Stack.Protected guard={entitled}>
        <Stack.Screen name="profiles" options={{ animation: 'fade' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !entitled}>
        <Stack.Screen name="no-membership" />
      </Stack.Protected>
      <Stack.Protected guard={session.status === 'error'}>
        <Stack.Screen name="unreachable" />
      </Stack.Protected>
      <Stack.Protected guard={session.status === 'signedOut'}>
        <Stack.Screen name="sign-in" />
        {/* Only on request ("Change server"): otherwise signing out would land here instead of on sign-in. */}
        <Stack.Protected guard={changing && !(server.status === 'ready' && server.fixed)}>
          <Stack.Screen name="server" />
        </Stack.Protected>
      </Stack.Protected>
    </Stack>
  );
}

/** Shown under the native splash screen (and on the web build) while the server and session load. */
function BootScreen() {
  return (
    <View style={bootStyles.screen} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <Logo variant="mark" height={72} />
      <ActivityIndicator color={colors.primary} style={bootStyles.spinner} />
    </View>
  );
}

const bootStyles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  spinner: { position: 'absolute', bottom: '18%' },
});
