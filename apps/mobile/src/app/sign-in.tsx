import { errorCode, rateLimitMessage, useSession, useSignIn, useSystemInfo } from '@viaucloudy/app-core';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { LogIn } from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { brand } from '../lib/brand';
import { useAppLayout } from '../lib/layout';
import { routes, safeHttpUrl } from '../lib/routes';
import { useServer } from '../lib/server';
import { displayHost, isInsecureServerUrl } from '../lib/serverAddress';
import { Button } from '../ui/Button';
import { Logo } from '../ui/Logo';
import { NotSecureBadge } from '../ui/NotSecureBadge';
import { Text } from '../ui/Text';
import { TextField } from '../ui/TextField';
import { colors, radii } from '../ui/theme';

function signInError(error: unknown): string {
  switch (errorCode(error)) {
    case 'invalid_credentials':
      return 'That email and password don’t match. Check them and try again.';
    case 'account_disabled':
      return 'This account has been disabled. Contact the person who runs this server.';
    case 'rate_limited':
      // The server's message, with the wait when the answer carried Retry-After.
      return rateLimitMessage(error, 'Too many attempts. Wait a minute, then try again.') ?? 'Too many attempts. Wait a minute, then try again.';
    case 'validation_failed':
      return 'Enter your email address and password.';
    case null:
      return 'Can’t reach the server. Check your connection and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

/**
 * Email + password sign-in. Accounts and memberships are created on the website (reader-app model): the app
 * offers no sign-up or purchase. "Forgot password" opens the web reset page.
 */
export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const session = useSession();
  const { state: server, setChanging } = useServer();
  const info = useSystemInfo();
  const signIn = useSignIn();
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});

  const serverUrl = server.status === 'ready' ? server.url : '';
  const serverName = info.data?.name ?? brand.name;
  const expired = session.state.status === 'signedOut' && session.state.reason === 'expired';

  const submit = () => {
    const nextMissing = {
      email: email.trim() ? undefined : 'Enter your email address.',
      password: password ? undefined : 'Enter your password.',
    };
    setMissing(nextMissing);
    if (nextMissing.email || nextMissing.password) return;
    signIn.mutate({ email: email.trim(), password });
  };

  const forgotPassword = () => {
    // The web app's public address (it may differ from the API address the app uses); only ever http(s).
    const base = (safeHttpUrl(info.data?.publicUrl) ?? serverUrl).replace(/\/+$/, '');
    if (!base) return;
    void WebBrowser.openBrowserAsync(`${base}/forgot-password`, {
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
      controlsColor: colors.primary,
      toolbarColor: colors.background,
    }).catch(() => undefined);
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + 40,
            paddingBottom: insets.bottom + 24,
            paddingHorizontal: layout.gutter,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.column, { maxWidth: layout.contentMaxWidth }]}>
          <Logo height={36} />
          <View style={styles.card}>
            <View style={{ gap: 6 }}>
              <Text variant="title" accessibilityRole="header">
                Sign in
              </Text>
              <Text tone="muted">
                {expired
                  ? 'Your session expired. Sign in again to keep watching.'
                  : `Use the account you created for ${serverName}.`}
              </Text>
            </View>
            {signIn.isError ? (
              <View style={styles.alert} accessibilityRole="alert" accessibilityLiveRegion="assertive">
                <Text variant="label" style={{ color: colors.text }}>
                  {signInError(signIn.error)}
                </Text>
              </View>
            ) : null}
            <TextField
              label="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="username"
              inputMode="email"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
              submitBehavior="submit"
              error={missing.email}
              editable={!signIn.isPending}
            />
            <TextField
              ref={passwordRef}
              label="Password"
              value={password}
              onChangeText={setPassword}
              password
              autoCapitalize="none"
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
              error={missing.password}
              editable={!signIn.isPending}
            />
            <Button
              label="Sign in"
              icon={LogIn}
              size="lg"
              block
              loading={signIn.isPending}
              onPress={submit}
            />
            <Button label="Forgot password?" variant="ghost" onPress={forgotPassword} />
          </View>

          <View style={styles.serverRow}>
            <Text variant="caption" tone="subtle" numberOfLines={1} style={styles.serverText}>
              {serverName} · {displayHost(serverUrl)}
            </Text>
            {isInsecureServerUrl(serverUrl) ? <NotSecureBadge style={styles.notSecure} /> : null}
            {server.status === 'ready' && !server.fixed ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change server"
                hitSlop={12}
                onPress={() => {
                  setChanging(true);
                  setTimeout(() => router.push(routes.server), 0);
                }}
              >
                <Text variant="caption" tone="primary">
                  Change server
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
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
  alert: {
    padding: 12,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255,84,112,0.16)',
    borderWidth: 1,
    borderColor: colors.danger,
  },
  serverRow: { flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: '100%' },
  serverText: { flexShrink: 1 },
  notSecure: { alignSelf: 'center' },
});
