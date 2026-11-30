import {
  rateLimitMessage,
  useProfiles,
  useSelectProfile,
  useSession,
  useSignOut,
} from '@viaucloudy/app-core';
import type { Profile } from '@viaucloudy/contracts';
import { router, useNavigation } from 'expo-router';
import { Lock, LogOut, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProfileAvatar } from '../features/profiles/ProfileAvatar';
import { PinSheet } from '../features/profiles/PinSheet';
import { useAppLayout } from '../lib/layout';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Logo } from '../ui/Logo';
import { Skeleton } from '../ui/Skeleton';
import { ErrorState } from '../ui/States';
import { Text } from '../ui/Text';
import { colors, radii } from '../ui/theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

const PIN_MESSAGES = {
  invalid_pin: 'That PIN isn’t right. Try again.',
  rate_limited: 'Too many wrong PINs. Wait a few minutes, then try again.',
  pin_required: 'Enter the 4-digit PIN.',
} as const;

/** "Who's watching?": pick a profile; locked profiles ask for their PIN, Kids profiles open Kids mode. */
export default function ProfilesScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const session = useSession();
  const profiles = useProfiles();
  const select = useSelectProfile();
  const signOut = useSignOut();
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const switching = !!session.profile;

  // Once the session runs on the picked profile, go to Home (the picker also serves "Switch profile"); a link the
  // app was opened with continues from there (root layout). Only while the picker is on screen: never replace a
  // screen that was opened on top of it in the meantime.
  const navigation = useNavigation();
  useEffect(() => {
    if (picked && session.profileId === picked && navigation.isFocused()) router.replace('/');
  }, [picked, session.profileId, navigation]);

  const choose = async (profile: Profile, pin?: string): Promise<string | null> => {
    setError(null);
    if (profile.id === session.profileId && !pin) {
      router.replace('/');
      return null;
    }
    try {
      const result = await select.mutateAsync({ profileId: profile.id, pin });
      if (result.ok) {
        setPinFor(null);
        setPicked(profile.id);
        return null;
      }
      // A sign-out (or another selection) came meanwhile: it decides what is shown, nothing to report.
      if (result.reason === 'superseded') return null;
      if (result.reason === 'pin_required' && !pin) {
        setPinFor(profile);
        return null;
      }
      // 429: the server's message says which limit (15 minutes, or the daily cap and how to reset it) and the wait.
      if (result.reason === 'rate_limited') return rateLimitMessage(result.error, PIN_MESSAGES.rate_limited) ?? PIN_MESSAGES.rate_limited;
      return PIN_MESSAGES[result.reason];
    } catch {
      const message = 'Couldn’t switch to this profile. Check your connection and try again.';
      if (!pin) setError(message);
      return message;
    }
  };

  const columns = layout.width >= 900 ? 5 : layout.width >= 600 ? 4 : 2;
  const tile = Math.min(
    layout.isTablet ? 150 : 128,
    Math.floor((Math.min(layout.width, 900) - layout.gutter * 2) / columns) - 24,
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={[styles.header, { paddingHorizontal: layout.gutter }]}>
        <Logo height={26} />
        {switching && router.canGoBack() ? (
          <IconButton icon={X} label="Close" onPress={() => router.back()} />
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + 32, paddingHorizontal: layout.gutter },
        ]}
      >
        <Text variant="display" align="center" accessibilityRole="header">
          Who’s watching?
        </Text>
        {error ? (
          <Text tone="danger" align="center" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}

        {profiles.isError ? (
          <ErrorState error={profiles.error} onRetry={() => void profiles.refetch()} />
        ) : (
          <View style={[styles.grid, { maxWidth: columns * (tile + 32) }]} accessibilityRole="list">
            {profiles.data
              ? profiles.data.map((profile) => {
                  const busy = select.isPending && select.variables?.profileId === profile.id && !pinFor;
                  return (
                    <Pressable
                      key={profile.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${profile.name}${profile.isKids ? ', Kids profile' : ''}${profile.hasPin ? ', locked with a PIN' : ''}${profile.id === session.profileId ? ', current profile' : ''}`}
                      accessibilityState={{ busy, selected: profile.id === session.profileId }}
                      disabled={select.isPending}
                      onPress={() => void choose(profile)}
                      style={(state) => {
                        const { pressed, focused } = state as WebPressState;
                        return [
                          styles.tile,
                          { width: tile + 24 },
                          pressed && styles.pressed,
                          focused && styles.focused,
                        ];
                      }}
                    >
                      <View>
                        <ProfileAvatar profile={profile} size={tile} />
                        {profile.id === session.profileId ? (
                          <View style={styles.current} pointerEvents="none" />
                        ) : null}
                      </View>
                      <View style={styles.nameRow}>
                        <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
                          {profile.name}
                        </Text>
                        {profile.hasPin ? <Lock size={14} color={colors.textMuted} /> : null}
                      </View>
                      {profile.isKids ? (
                        <Badge label="Kids" tone="highlight" style={{ alignSelf: 'center' }} />
                      ) : (
                        <View style={{ height: 18 }} />
                      )}
                    </Pressable>
                  );
                })
              : Array.from({ length: 4 }, (_, i) => (
                  <View key={i} style={[styles.tile, { width: tile + 24 }]}>
                    <Skeleton style={{ width: tile, height: tile, borderRadius: radii.lg }} />
                    <Skeleton style={{ width: tile * 0.6, height: 16 }} />
                  </View>
                ))}
          </View>
        )}

        {!switching ? (
          <Button
            label="Sign out"
            icon={LogOut}
            variant="ghost"
            loading={signOut.isPending}
            onPress={() => signOut.mutate()}
          />
        ) : null}
      </ScrollView>

      <PinSheet
        profile={pinFor}
        onClose={() => setPinFor(null)}
        onSubmit={(pin) => (pinFor ? choose(pinFor, pin) : Promise.resolve(null))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 28, paddingTop: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, width: '100%' },
  tile: {
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: radii.lg,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
  focused: { borderColor: colors.focusRing },
  current: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.lg,
    borderWidth: 3,
    borderColor: colors.text,
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%' },
  name: { flexShrink: 1 },
});
