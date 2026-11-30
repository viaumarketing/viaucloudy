import {
  formatQuality,
  formatSubscriptionStatus,
  useSession,
  useSignOut,
  useSystemInfo,
  useUpdateProfile,
} from '@viaucloudy/app-core';
import { router } from 'expo-router';
import {
  CircleCheck,
  Circle,
  Info,
  LockOpen,
  LogOut,
  MonitorSmartphone,
  RefreshCcw,
  Server,
  Signal,
} from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLayout } from '../../lib/layout';
import { CELLULAR_QUALITY_OPTIONS } from '../../lib/playbackPrefs';
import { routes } from '../../lib/routes';
import { useServer } from '../../lib/server';
import { displayHost, isInsecureServerUrl } from '../../lib/serverAddress';
import { useAppSettings } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { ListRow, ListSection } from '../../ui/ListRow';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

/** react-native-web's Switch takes its "on" thumb colour from `activeThumbColor` (a teal default otherwise). */
const WEB_SWITCH_COLORS = (Platform.OS === 'web' ? { activeThumbColor: colors.text } : {}) as object;

function confirm(title: string, message: string, action: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (globalThis.confirm?.(`${title}\n\n${message}`) ?? true) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}

/**
 * App settings (autoplay, mobile data quality), the account in read-only form (memberships are managed on the
 * website: no plans, prices or purchase links here), devices, about and sign out. Kids profiles only see the
 * playback settings and About.
 */
export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const { me, profile, isKidsProfile } = useSession();
  const { settings, update } = useAppSettings();
  const updateProfile = useUpdateProfile();
  const signOut = useSignOut();
  const { state: server, forget } = useServer();
  const info = useSystemInfo();
  const [qualitySheet, setQualitySheet] = useState(false);

  const cellular = CELLULAR_QUALITY_OPTIONS.find((o) => o.value === settings.cellularQuality)!;
  const autoplay = profile?.autoplayNextEpisode ?? true;
  const entitlements = me?.entitlements;
  const subscription = me?.subscription;
  const serverUrl = server.status === 'ready' ? server.url : '';

  const changeServer = () =>
    confirm('Change server?', 'You will be signed out of this server on this device.', 'Sign out', () => {
      void signOut.mutateAsync().finally(() => void forget());
    });

  return (
    <View style={styles.screen}>
      <ScreenHeader title={isKidsProfile ? 'Settings' : 'Settings & account'} fallback={routes.me} />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingHorizontal: layout.gutter, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={[styles.column, { maxWidth: 720 }]}>
          <ListSection title="Playback">
            <ListRow
              title="Autoplay next episode"
              subtitle={`For ${profile?.name ?? 'this profile'} on every device`}
              trailing={
                <Switch
                  value={autoplay}
                  disabled={!profile || updateProfile.isPending}
                  onValueChange={(value) => {
                    if (profile)
                      updateProfile.mutate({ id: profile.id, input: { autoplayNextEpisode: value } });
                  }}
                  trackColor={{ true: colors.primaryFill, false: colors.surfaceHover }}
                  thumbColor={colors.text}
                  ios_backgroundColor={colors.surfaceHover}
                  {...WEB_SWITCH_COLORS}
                  accessibilityLabel="Autoplay next episode"
                />
              }
            />
            <ListRow
              icon={Signal}
              title="Mobile data quality"
              subtitle={`${cellular.label}: ${cellular.description}`}
              onPress={() => setQualitySheet(true)}
              accessibilityHint="Choose the highest quality on mobile data"
            />
          </ListSection>
          {updateProfile.isError ? (
            <Text variant="caption" tone="danger" accessibilityRole="alert">
              Couldn’t save the autoplay setting. Check your connection and try again.
            </Text>
          ) : null}

          {!isKidsProfile && me ? (
            <ListSection
              title="Account"
              footer="Your membership is managed outside the app. Contact the person who runs this server with questions about your account."
            >
              <ListRow title="Email" subtitle={me.user.email} />
              <ListRow
                title="Membership"
                subtitle={
                  entitlements?.isStaff && !subscription
                    ? 'Server administrator'
                    : [
                        entitlements?.planName,
                        subscription ? formatSubscriptionStatus(subscription.status) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Active'
                }
              />
              {entitlements ? (
                <ListRow
                  title="Your plan includes"
                  subtitle={`Up to ${formatQuality(entitlements.maxQuality, 'long')} · ${entitlements.maxStreams} screen${entitlements.maxStreams === 1 ? '' : 's'} at a time · ${entitlements.maxProfiles} profile${entitlements.maxProfiles === 1 ? '' : 's'}`}
                />
              ) : null}
              <ListRow
                icon={MonitorSmartphone}
                title="Devices"
                subtitle="Where your account is signed in"
                onPress={() => router.push(routes.devices)}
              />
            </ListSection>
          ) : null}

          <ListSection title="This app">
            <ListRow
              icon={Server}
              title={info.data?.name ?? 'Server'}
              subtitle={displayHost(serverUrl)}
              trailing={
                server.status === 'ready' && !server.fixed && !isKidsProfile ? (
                  <Button
                    label="Change"
                    size="sm"
                    variant="secondary"
                    accessibilityLabel="Change server"
                    onPress={changeServer}
                  />
                ) : undefined
              }
            />
            {isInsecureServerUrl(serverUrl) ? (
              <ListRow
                icon={LockOpen}
                title="Not secure"
                subtitle="This server doesn’t use https: your password and session are sent unencrypted. Ask the person who runs it for an https:// address."
                destructive
              />
            ) : null}
            <ListRow icon={Info} title="About" onPress={() => router.push(routes.about)} />
            <ListRow icon={RefreshCcw} title="Switch profile" onPress={() => router.push(routes.profiles)} />
          </ListSection>

          {!isKidsProfile ? (
            <ListSection>
              <ListRow
                icon={LogOut}
                title="Sign out"
                destructive
                onPress={() =>
                  confirm(
                    'Sign out?',
                    'You will need your email and password to sign in again.',
                    'Sign out',
                    () => signOut.mutate(),
                  )
                }
              />
            </ListSection>
          ) : null}
        </View>
      </ScrollView>

      <Sheet visible={qualitySheet} title="Mobile data quality" onClose={() => setQualitySheet(false)}>
        <Text tone="muted" style={{ marginBottom: 8 }}>
          On Wi-Fi you always get the best quality your plan allows.
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Mobile data quality">
          {CELLULAR_QUALITY_OPTIONS.map((option) => {
            const selected = option.value === settings.cellularQuality;
            return (
              <ListRow
                key={option.value}
                title={option.label}
                subtitle={option.description}
                checked={selected}
                trailing={
                  selected ? (
                    <CircleCheck size={22} color={colors.primary} />
                  ) : (
                    <Circle size={22} color={colors.textSubtle} />
                  )
                }
                onPress={() => {
                  update({ cellularQuality: option.value });
                  setQualitySheet(false);
                }}
              />
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: 20, alignItems: 'center' },
  column: { width: '100%', gap: 24 },
});
