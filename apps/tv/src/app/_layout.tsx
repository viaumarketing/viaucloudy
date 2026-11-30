import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans/800ExtraBold';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { SessionGate } from '../features/shell/SessionGate';
import { ServerAddressScreen } from '../features/server/ServerAddressScreen';
import { ClientProvider } from '../lib/client';
import { ServerProvider, useServer } from '../lib/server';
import { installFocusEngine } from '../tv/engine';
import { LoadingState } from '../ui/States';
import { colors } from '../ui/theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  useEffect(installFocusEngine, []);

  const ready = fontsLoaded || Boolean(fontError);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  return (
    <View style={styles.root}>
      <StatusBar hidden />
      {ready ? (
        <ServerProvider>
          <ServerRoot />
        </ServerProvider>
      ) : null}
    </View>
  );
}

/** No server yet: ask for its address (operable with the remote). Otherwise the app for that server. */
function ServerRoot() {
  const { state } = useServer();
  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'unset') return <ServerAddressScreen />;
  return (
    <ClientProvider key={state.url} serverUrl={state.url}>
      <SessionGate />
    </ClientProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
});
