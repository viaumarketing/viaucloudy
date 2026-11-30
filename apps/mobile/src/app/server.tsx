import { router } from 'expo-router';
import { ArrowRight, ChevronLeft, Server } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { brand } from '../lib/brand';
import { useAppLayout } from '../lib/layout';
import { checkServerAddress, displayHost, ServerAddressProblem } from '../lib/serverAddress';
import { useServer } from '../lib/server';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Logo } from '../ui/Logo';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { colors, radii } from '../ui/theme';

/**
 * First launch of a build without a server baked in: ask for the server address and check that a server
 * answers there (GET /api/v1/system/info) before remembering it.
 */
export default function ServerScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const { state, choose, setChanging } = useServer();
  const current = state.status === 'ready' ? state.url : '';
  const [address, setAddress] = useState(current ? displayHost(current) : '');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  // Leaving the screen (back) ends "Change server".
  useEffect(() => () => setChanging(false), [setChanging]);

  // "Change server" from sign-in: back to it. After a server switch the app was remounted for the new server,
  // so there may be no history entry to go back to: sign-in is the screen to return to either way.
  const backToSignIn = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/sign-in');
  };

  const submit = async () => {
    setError(null);
    setChecking(true);
    try {
      const { url } = await checkServerAddress(address, (input, init) => fetch(input, init));
      // Another server remounts the app for it (fresh session and cache); the same one just goes back.
      if (url === current) backToSignIn();
      else await choose(url);
    } catch (err) {
      setError(
        err instanceof ServerAddressProblem
          ? err.reason === 'unreachable'
            ? 'We couldn’t reach that address. Check it, and that this device is on the right network.'
            : err.message
          : 'We couldn’t check that address. Try again.',
      );
    } finally {
      setChecking(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {current ? (
        <View style={[styles.back, { top: insets.top + 4, left: layout.gutter - 8 }]}>
          <IconButton icon={ChevronLeft} label="Back to sign in" size={26} onPress={backToSignIn} />
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + 48,
            paddingBottom: insets.bottom + 24,
            paddingHorizontal: layout.gutter,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.column, { maxWidth: layout.contentMaxWidth }]}>
          <Logo height={34} />
          <View style={styles.card}>
            <View style={styles.iconWrap}>
              <Server size={26} color={colors.primary} />
            </View>
            <Text variant="title" accessibilityRole="header">
              Connect to your server
            </Text>
            <Text tone="muted">
              Enter the address you use to watch {brand.name} in a browser, for example watch.example.com or
              192.168.1.20:8080.
            </Text>
            <TextField
              label="Server address"
              value={address}
              onChangeText={(text) => {
                setAddress(text);
                if (error) setError(null);
              }}
              placeholder="watch.example.com"
              autoCapitalize="none"
              autoComplete="url"
              keyboardType="url"
              textContentType="URL"
              inputMode="url"
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
              error={error}
              editable={!checking}
            />
            <Button
              label={checking ? 'Checking…' : 'Continue'}
              icon={ArrowRight}
              loading={checking}
              disabled={!address.trim()}
              onPress={() => void submit()}
              block
              size="lg"
            />
          </View>
          <Text variant="caption" tone="subtle" align="center">
            Ask the person who runs the server if you don’t know the address.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  back: { position: 'absolute', zIndex: 2 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  column: { width: '100%', gap: 28, alignItems: 'center' },
  card: {
    alignSelf: 'stretch',
    gap: 16,
    padding: 24,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(76,141,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
