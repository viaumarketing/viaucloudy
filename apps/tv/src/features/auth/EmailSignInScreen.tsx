import { isApiError, rateLimitMessage, useSignIn } from '@viaucloudy/app-core';
import { useRouter } from 'expo-router';
import { Eye, EyeOff, LogIn, Mail, QrCode, KeyRound } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { brand } from '../../lib/brand';
import { useBackHandler } from '../../tv/back';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';
import { OnScreenKeyboard } from '../keyboard/OnScreenKeyboard';
import { TextDisplay } from '../keyboard/TextDisplay';

type Field = 'email' | 'password';

/** Why a sign-in failed, for the viewer. */
export function signInErrorMessage(error: unknown): string {
  if (isApiError(error, 'invalid_credentials')) return 'That email and password don’t match. Check both and try again.';
  if (isApiError(error, 'account_disabled')) return 'This account has been disabled. Contact the service’s support.';
  if (isApiError(error, 'rate_limited')) return rateLimitMessage(error, 'Too many attempts. Wait a minute, then try again.') ?? 'Too many attempts. Wait a minute, then try again.';
  if (isApiError(error, 'validation_failed')) return 'Enter a valid email address and your password.';
  if (!isApiError(error)) return 'Can’t reach the server. Check the connection and try again.';
  return 'Couldn’t sign in. Try again in a moment.';
}

/**
 * The secondary sign-in: email and password typed with the on-screen keyboard. Selecting a field points the
 * keyboard at it; "Next" moves from email to password, then signs in.
 */
export function EmailSignInScreen() {
  const router = useRouter();
  const signIn = useSignIn();
  const [field, setField] = useState<Field>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = email.trim().length > 3 && email.includes('@') && password.length > 0;

  const submit = () => {
    if (!canSubmit) {
      setError(!email.includes('@') ? 'Enter the email address of your account.' : 'Enter your password.');
      setField(!email.includes('@') ? 'email' : 'password');
      return;
    }
    setError(null);
    signIn.mutate(
      { email: email.trim(), password },
      { onError: (failure) => setError(signInErrorMessage(failure)) },
    );
  };

  const onKeyboardSubmit = () => {
    if (field === 'email') setField('password');
    else submit();
  };

  // Back from the password field returns to the email field before leaving the screen.
  useBackHandler(() => {
    setField('email');
    return true;
  }, field === 'password');

  const value = field === 'email' ? email : password;
  const setValue = (next: string) => {
    setError(null);
    if (field === 'email') setEmail(next.replace(/\s/g, ''));
    else setPassword(next);
  };

  return (
    <View style={styles.screen} testID="email-sign-in-screen">
      <View style={styles.form}>
        <Logo width={300} />
        <Text variant="display" style={{ marginTop: u(56) }}>
          Sign in with email
        </Text>
        <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(12), maxWidth: u(780) }}>
          {`Use the email and password of your ${brand.name} account.`}
        </Text>
        <NotSecureBadge style={{ marginTop: u(20) }} />

        <View style={{ gap: u(24), marginTop: u(44) }}>
          <TextDisplay
            label="Email"
            value={email}
            placeholder="you@example.com"
            icon={Mail}
            active={field === 'email'}
            onPress={() => setField('email')}
            testID="field-email"
          />
          <View style={styles.row}>
            <TextDisplay
              label="Password"
              value={password}
              placeholder="Your password"
              icon={KeyRound}
              secure
              revealed={revealed}
              active={field === 'password'}
              onPress={() => setField('password')}
              width={640}
              testID="field-password"
            />
            <Button
              label={revealed ? 'Hide password' : 'Show password'}
              icon={revealed ? EyeOff : Eye}
              iconOnly
              onPress={() => setRevealed((value) => !value)}
            />
          </View>
        </View>

        <View style={styles.message} accessibilityLiveRegion="polite">
          {error ? (
            <Text variant="body" tone="danger" testID="sign-in-error">
              {error}
            </Text>
          ) : null}
        </View>

        <View style={styles.row}>
          <Button
            label={signIn.isPending ? 'Signing in…' : 'Sign in'}
            icon={LogIn}
            variant="primary"
            size="lg"
            busy={signIn.isPending}
            onPress={submit}
            testID="sign-in-submit"
          />
          <Button label="Use a code instead" icon={QrCode} size="lg" variant="ghost" onPress={() => router.back()} />
        </View>
      </View>

      <View style={styles.keyboard}>
        <Text variant="caption" tone="muted" style={styles.keyboardLabel}>
          {field === 'email' ? 'Typing your email' : 'Typing your password'}
        </Text>
        <OnScreenKeyboard
          key={field}
          mode={field === 'email' ? 'email' : 'password'}
          value={value}
          onChange={setValue}
          onSubmit={onKeyboardSubmit}
          submitLabel={field === 'email' ? 'Next' : 'Sign in'}
          autoFocus
          testID="keyboard"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: safe.x + u(24),
    paddingVertical: safe.y,
    gap: u(80),
    backgroundColor: colors.background,
  },
  form: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: u(24) },
  message: { minHeight: u(64), justifyContent: 'center', marginVertical: u(12) },
  keyboard: {
    padding: u(32),
    borderRadius: u(24),
    backgroundColor: colors.backgroundAlt,
    borderWidth: u(2),
    borderColor: colors.border,
    gap: u(20),
  },
  keyboardLabel: { textTransform: 'uppercase', letterSpacing: u(1.5) },
});
