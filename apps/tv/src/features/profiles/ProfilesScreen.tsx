import {
  rateLimitMessage,
  useProfiles,
  useSelectProfile,
  useSession,
  useSignOut,
  type SelectProfileResult,
} from '@viaucloudy/app-core';
import type { Profile } from '@viaucloudy/contracts';
import { useRouter } from 'expo-router';
import { Delete, Lock, LogOut } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Focusable } from '../../tv/Focusable';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { TVFocusGuideView } from '../../tv/primitives';
import { Avatar } from '../../ui/Avatar';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Logo } from '../../ui/Logo';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';

const TILE = 220;

/**
 * "Who's watching?": the account's profiles as big avatar tiles. PIN-locked profiles ask for their PIN on a
 * number pad; Kids profiles open the Kids experience. Profiles are added and edited on the website.
 */
export function ProfilesScreen() {
  const router = useRouter();
  const session = useSession();
  const profiles = useProfiles();
  const select = useSelectProfile();
  const signOut = useSignOut();
  const [pinFor, setPinFor] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = (profile: Profile, pin?: string): Promise<SelectProfileResult | null> => {
    setError(null);
    return select
      .mutateAsync({ profileId: profile.id, pin })
      .then((result) => {
        if (result.ok) {
          setPinFor(null);
          // Opened from a browse screen ("Switch profile"): drop the previous profile's screens, so Back on the
          // new Home leaves the app instead of returning to them.
          if (router.canDismiss()) router.dismissAll();
          router.replace('/home');
        } else if (result.reason === 'pin_required') setPinFor(profile);
        return result;
      })
      .catch(() => {
        setError('Couldn’t switch profiles. Check the connection and try again.');
        return null;
      });
  };

  const list = profiles.data ?? [];
  const current = session.profile?.id;

  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID="profiles-screen">
        <Logo width={260} />
        <View style={styles.center}>
          <Text variant="hero" align="center">
            Who’s watching?
          </Text>
          {profiles.isError ? (
            <ErrorState error={profiles.error} onRetry={() => void profiles.refetch()} style={{ flex: 0, marginTop: u(48) }} />
          ) : (
            <ScrollView horizontal contentContainerStyle={styles.tiles} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
              <TVFocusGuideView autoFocus style={styles.tilesInner}>
                {profiles.isLoading
                  ? [0, 1, 2].map((index) => (
                      <View key={index} style={styles.tile}>
                        <Skeleton style={{ width: u(TILE), height: u(TILE), borderRadius: u(TILE * 0.18) }} />
                        <Skeleton style={{ width: u(140), height: u(32), borderRadius: u(8), marginTop: u(24) }} />
                      </View>
                    ))
                  : list.map((profile, index) => (
                      <ProfileTile
                        key={profile.id}
                        profile={profile}
                        preferred={current ? profile.id === current : index === 0}
                        busy={select.isPending && select.variables?.profileId === profile.id && !pinFor}
                        onPress={() => void choose(profile)}
                      />
                    ))}
              </TVFocusGuideView>
            </ScrollView>
          )}
          <View style={styles.error} accessibilityLiveRegion="polite">
            {error ? (
              <Text variant="body" tone="danger" align="center">
                {error}
              </Text>
            ) : (
              <Text variant="body" tone="subtle" align="center">
                Add and edit profiles on the website, under Account.
              </Text>
            )}
          </View>
        </View>
        <View style={styles.footer}>
          <Button label="Sign out" icon={LogOut} variant="ghost" busy={signOut.isPending} onPress={() => signOut.mutate()} />
        </View>
        {pinFor ? <PinDialog profile={pinFor} onSubmit={(pin) => choose(pinFor, pin)} onClose={() => setPinFor(null)} /> : null}
      </View>
    </FocusMemoryScope>
  );
}

function ProfileTile({
  profile,
  preferred,
  busy,
  onPress,
}: {
  profile: Profile;
  preferred: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      onPress={busy ? undefined : onPress}
      hasTVPreferredFocus={preferred}
      focusScale={1.1}
      radius={u(TILE * 0.18)}
      ring={false}
      accessibilityLabel={`${profile.name}${profile.isKids ? ', kids profile' : ''}${profile.hasPin ? ', locked with a PIN' : ''}`}
      testID={`profile-${profile.name}`}
      style={styles.tile}
    >
      {({ focused }) => (
        <View style={{ alignItems: 'center' }}>
          <View
            style={[
              styles.avatarFrame,
              { borderColor: focused ? colors.focusRing : 'transparent', opacity: busy ? 0.6 : 1 },
            ]}
          >
            <Avatar url={profile.avatarUrl} name={profile.name} size={TILE} />
          </View>
          <View style={styles.nameRow}>
            <Text variant="title" tone={focused ? 'default' : 'muted'} weight={focused ? 'bold' : 'semibold'} numberOfLines={1}>
              {profile.name}
            </Text>
            {profile.hasPin ? <Icon icon={Lock} size={26} color={focused ? colors.text : colors.textSubtle} /> : null}
          </View>
          {profile.isKids ? (
            <View style={{ marginTop: u(8) }}>
              <Badge label="KIDS" tone="brand" />
            </View>
          ) : null}
        </View>
      )}
    </Focusable>
  );
}

const PAD: Array<{ key: string; label: string }> = [
  ...'123456789'.split('').map((d) => ({ key: d, label: d })),
  { key: 'clear', label: 'Clear' },
  { key: '0', label: '0' },
  { key: 'delete', label: '⌫' },
];

function PinDialog({
  profile,
  onSubmit,
  onClose,
}: {
  profile: Profile;
  onSubmit: (pin: string) => Promise<SelectProfileResult | null>;
  onClose: () => void;
}) {
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const shake = useRef(new Animated.Value(0)).current;

  const submitted = useRef(false);
  const submit = useRef(onSubmit);
  submit.current = onSubmit;

  // Four digits submit once; a wrong PIN clears the dots and shakes them.
  useEffect(() => {
    if (pin.length < 4) {
      submitted.current = false;
      return;
    }
    if (submitted.current) return;
    submitted.current = true;
    setChecking(true);
    void submit.current(pin).then((result) => {
      setChecking(false);
      if (!result) {
        setPin('');
        setMessage('Couldn’t check the PIN. Check the connection and try again.');
      } else if (!result.ok) {
        setPin('');
        // A sign-out (or another selection) came meanwhile: it decides what is shown, nothing to report.
        if (result.reason === 'superseded') return;
        setMessage(
          result.reason === 'rate_limited'
            ? (rateLimitMessage(result.error, 'Too many wrong PINs. Wait a few minutes, then try again.') ?? 'Too many wrong PINs. Wait a few minutes, then try again.')
            : 'That PIN isn’t right. Try again.',
        );
        Animated.sequence(
          [12, -12, 8, -8, 0].map((toValue) =>
            Animated.timing(shake, { toValue: u(toValue), duration: 60, useNativeDriver: Platform.OS !== 'web' }),
          ),
        ).start();
      }
    });
  }, [pin, shake]);

  const press = (key: string) => {
    if (checking) return;
    setMessage(null);
    if (key === 'delete') setPin((value) => value.slice(0, -1));
    else if (key === 'clear') setPin('');
    else setPin((value) => (value.length < 4 ? value + key : value));
  };

  return (
    <Dialog onClose={onClose} testID="pin-dialog">
      <View style={{ alignItems: 'center' }}>
        <Avatar url={profile.avatarUrl} name={profile.name} size={120} />
        <Text variant="heading" align="center" style={{ marginTop: u(24) }}>
          {`Enter the PIN for ${profile.name}`}
        </Text>
        <Animated.View style={[styles.dots, { transform: [{ translateX: shake }] }]} accessibilityLabel={`${pin.length} of 4 digits entered`}>
          {[0, 1, 2, 3].map((index) => (
            <View key={index} style={[styles.dot, index < pin.length && styles.dotFilled]} />
          ))}
        </Animated.View>
        <View style={{ minHeight: u(40) }} accessibilityLiveRegion="polite">
          {message ? (
            <Text variant="body" tone="danger" align="center">
              {message}
            </Text>
          ) : null}
        </View>
        <View style={styles.pad}>
          {PAD.map((key, index) => (
            <Focusable
              key={key.key}
              onPress={() => press(key.key)}
              hasTVPreferredFocus={index === 0}
              focusScale={1.08}
              radius={u(14)}
              accessibilityLabel={key.key === 'delete' ? 'Delete' : key.label}
              testID={`pin-${key.key}`}
              contentStyle={({ focused }) => [styles.padKey, { backgroundColor: focused ? colors.text : 'rgba(255,255,255,0.08)' }]}
            >
              {({ focused }) =>
                key.key === 'delete' ? (
                  <Icon icon={Delete} size={34} color={focused ? colors.onLight : colors.text} />
                ) : (
                  <Text variant="heading" tone={focused ? 'onLight' : 'default'} style={key.key === 'clear' ? { fontSize: u(26) } : undefined}>
                    {key.label}
                  </Text>
                )
              }
            </Focusable>
          ))}
        </View>
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: safe.x + u(24),
    paddingVertical: safe.y + u(16),
    backgroundColor: colors.background,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tiles: { paddingHorizontal: u(40), paddingVertical: u(56) },
  tilesInner: { flexDirection: 'row', gap: u(56) },
  tile: { alignItems: 'center', width: u(TILE + 40) },
  avatarFrame: {
    borderWidth: u(6),
    borderRadius: u(TILE * 0.18 + 8),
    padding: u(4),
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: u(10), marginTop: u(20), maxWidth: u(TILE + 40) },
  error: { minHeight: u(48), marginTop: u(8) },
  footer: { alignItems: 'center' },
  dots: { flexDirection: 'row', gap: u(24), marginTop: u(32), marginBottom: u(16) },
  dot: { width: u(28), height: u(28), borderRadius: u(14), borderWidth: u(3), borderColor: colors.textMuted },
  dotFilled: { backgroundColor: colors.text, borderColor: colors.text },
  pad: { flexDirection: 'row', flexWrap: 'wrap', width: u(3 * 140 + 2 * 16), gap: u(16), marginTop: u(16) },
  padKey: { width: u(140), height: u(96), alignItems: 'center', justifyContent: 'center' },
});
