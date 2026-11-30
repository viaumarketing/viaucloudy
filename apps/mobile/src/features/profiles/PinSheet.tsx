import type { Profile } from '@viaucloudy/contracts';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Animated, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';
import { colors, fonts, radii } from '../../ui/theme';
import { ProfileAvatar } from './ProfileAvatar';

export interface PinSheetProps {
  profile: Profile | null;
  onClose(): void;
  /** Resolves with an error message to show, or null when the PIN was accepted. */
  onSubmit(pin: string): Promise<string | null>;
}

/** Four-digit PIN entry for a locked profile (numeric keypad, submits on the fourth digit). */
export function PinSheet({ profile, onClose, onSubmit }: PinSheetProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const shake = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setPin('');
    setError(null);
    if (profile) setTimeout(() => inputRef.current?.focus(), 250);
  }, [profile]);

  const change = async (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPin(digits);
    setError(null);
    if (digits.length < 4) return;
    setBusy(true);
    const message = await onSubmit(digits);
    setBusy(false);
    if (message) {
      setError(message);
      setPin('');
      Animated.sequence(
        [10, -10, 8, -8, 0].map((toValue) =>
          Animated.timing(shake, { toValue, duration: 50, useNativeDriver: Platform.OS !== 'web' }),
        ),
      ).start();
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  };

  return (
    <Sheet visible={!!profile} title="Enter your PIN" onClose={onClose} maxWidth={440}>
      {profile ? (
        <View style={styles.body}>
          <ProfileAvatar profile={profile} size={64} />
          <Text tone="muted" align="center">
            {profile.name}’s profile is locked.
          </Text>
          <Pressable
            onPress={() => inputRef.current?.focus()}
            accessibilityRole="none"
            accessible={false}
            importantForAccessibility="no"
          >
            <Animated.View style={[styles.boxes, { transform: [{ translateX: shake }] }]}>
              {[0, 1, 2, 3].map((i) => (
                <View
                  key={i}
                  style={[
                    styles.box,
                    i === pin.length && !busy && styles.boxActive,
                    !!error && styles.boxError,
                  ]}
                >
                  {i < pin.length ? <View style={styles.dot} /> : null}
                </View>
              ))}
            </Animated.View>
          </Pressable>
          <TextInput
            ref={inputRef}
            value={pin}
            onChangeText={(value) => void change(value)}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={4}
            secureTextEntry
            autoComplete="off"
            textContentType="oneTimeCode"
            editable={!busy}
            accessibilityLabel={`PIN for ${profile.name}, 4 digits`}
            style={styles.hiddenInput}
            caretHidden
          />
          <View style={styles.status} accessibilityLiveRegion="polite">
            {busy ? (
              <ActivityIndicator color={colors.primary} />
            ) : error ? (
              <Text variant="label" tone="danger" align="center" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', gap: 14, paddingVertical: 8 },
  boxes: { flexDirection: 'row', gap: 12, marginTop: 4 },
  box: {
    width: 52,
    height: 60,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxActive: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  dot: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.text },
  hiddenInput: {
    position: 'absolute',
    opacity: 0.01,
    width: 1,
    height: 1,
    color: 'transparent',
    fontFamily: fonts.regular,
  },
  status: { minHeight: 24, justifyContent: 'center' },
});
