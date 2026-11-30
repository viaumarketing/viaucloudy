import {
  formatPlatform,
  formatRelativeTime,
  useSession,
  useDevices,
  useRevokeDevice,
  useSignOutAllDevices,
} from '@viaucloudy/app-core';
import type { Platform as ClientPlatform } from '@viaucloudy/contracts';
import { Redirect } from 'expo-router';
import { Globe, LogOut, Monitor, Smartphone, Tablet, Tv } from 'lucide-react-native';
import { Alert, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { IconButton } from '../../ui/IconButton';
import { ListSection } from '../../ui/ListRow';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

function iconFor(platform: string) {
  switch (platform as ClientPlatform) {
    case 'ios':
    case 'android':
      return Smartphone;
    case 'ipados':
    case 'android_tablet':
      return Tablet;
    case 'web':
      return Globe;
    case 'android_tv':
    case 'fire_tv':
    case 'apple_tv':
    case 'tizen':
    case 'webos':
      return Tv;
    default:
      return Monitor;
  }
}

function confirm(title: string, message: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (globalThis.confirm?.(`${title}\n\n${message}`) ?? true) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: onConfirm },
  ]);
}

/** Devices signed in to the account; sign one (or all others) out. */
export default function DevicesScreen() {
  const { isKidsProfile } = useSession();
  // Kids mode has no account settings (a link to this screen from a Kids profile goes to Settings).
  if (isKidsProfile) return <Redirect href={routes.settings} />;
  return <Devices />;
}

function Devices() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const devices = useDevices();
  const revoke = useRevokeDevice();
  const signOutAll = useSignOutAllDevices();
  const others = (devices.data ?? []).filter((d) => !d.current);

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Devices" fallback={routes.settings} />
      {devices.isError && !devices.data ? (
        <ErrorState error={devices.error} onRetry={() => void devices.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingHorizontal: layout.gutter, paddingBottom: insets.bottom + 32 },
          ]}
        >
          <View style={[styles.column, { maxWidth: 720 }]}>
            <Text tone="muted">
              These devices are signed in to your account. Sign out any you don’t recognise, then change your
              password on the website.
            </Text>
            <ListSection>
              {devices.data
                ? devices.data.map((device) => {
                    const Icon = iconFor(device.platform);
                    const busy = revoke.isPending && revoke.variables === device.id;
                    return (
                      <View key={device.id} style={styles.row}>
                        <Icon size={22} color={colors.textMuted} />
                        {/* One element for screen readers; the sign-out button stays separately reachable
                            (an accessible row would swallow it on iOS). */}
                        <View
                          style={styles.text}
                          accessible
                          accessibilityLabel={`${device.name}, ${formatPlatform(device.platform)}${device.current ? ', this device' : ''}, active ${formatRelativeTime(device.lastSeenAt)}`}
                        >
                          <View style={styles.nameRow}>
                            <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                              {device.name}
                            </Text>
                            {device.current ? <Badge label="This device" tone="outline" /> : null}
                          </View>
                          <Text variant="caption" tone="muted" numberOfLines={2}>
                            {formatPlatform(device.platform)}
                            {device.appVersion ? ` · v${device.appVersion}` : ''}
                            {` · Active ${formatRelativeTime(device.lastSeenAt)}`}
                          </Text>
                        </View>
                        {!device.current ? (
                          <IconButton
                            icon={LogOut}
                            label={`Sign out ${device.name}`}
                            color={colors.danger}
                            disabled={busy}
                            onPress={() =>
                              confirm(`Sign out ${device.name}?`, 'Anything playing there stops.', () =>
                                revoke.mutate(device.id),
                              )
                            }
                          />
                        ) : null}
                      </View>
                    );
                  })
                : [0, 1, 2].map((i) => (
                    <View key={i} style={styles.row}>
                      <Skeleton style={{ width: 22, height: 22 }} />
                      <View style={[styles.text, { gap: 6 }]}>
                        <Skeleton style={{ width: '50%', height: 16 }} />
                        <Skeleton style={{ width: '70%', height: 12 }} />
                      </View>
                    </View>
                  ))}
            </ListSection>
            {revoke.isError || signOutAll.isError ? (
              <Text variant="caption" tone="danger" accessibilityRole="alert">
                Couldn’t sign that device out. Try again.
              </Text>
            ) : null}
            {others.length > 1 ? (
              <Button
                label="Sign out of all other devices"
                icon={LogOut}
                variant="secondary"
                loading={signOutAll.isPending}
                onPress={() =>
                  confirm(
                    'Sign out of all other devices?',
                    'Every device except this one is signed out.',
                    () => signOutAll.mutate(),
                  )
                }
              />
            ) : null}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: 20, alignItems: 'center' },
  column: { width: '100%', gap: 16 },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  text: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
