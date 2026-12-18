import {
  formatPlatform,
  formatQuality,
  useLegalInfo,
  useSession,
  useSignOut,
  useSystemInfo,
  useUpdateProfile,
} from '@vyntrix/app-core';
import { useRouter } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import { Info, LogOut, MonitorPlay, Server, UserRound, Users } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { brand } from '../../lib/brand';
import { displayUrl, languageName } from '../../lib/format';
import { appVersion, buildNumber, clientIdentity, tvPlatform } from '../../lib/identity';
import { displayHost } from '../../lib/serverAddress';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { useServer } from '../../lib/server';
import { Focusable } from '../../tv/Focusable';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { TVFocusGuideView } from '../../tv/primitives';
import { Avatar } from '../../ui/Avatar';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { Text } from '../../ui/Text';
import { useToast } from '../../ui/Toast';
import { colors, u } from '../../ui/theme';
import { CONTENT_LEFT } from '../browse/layout';

export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
export const TVDB_NOTICE =
  'TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by TheTVDB.com or its affiliates.';

type SectionId = 'profile' | 'account' | 'device' | 'about';

interface Section {
  id: SectionId;
  label: string;
  icon: LucideIcon;
}

/**
 * Settings, tvOS style: sections on the left (focusing one shows it on the right). Kids profiles only see their
 * profile and About — signing the TV out or changing the server needs a grown-up profile.
 */
export function SettingsScreen() {
  const { isKidsProfile } = useSession();
  const sections: Section[] = isKidsProfile
    ? [
        { id: 'profile', label: 'Profile', icon: UserRound },
        { id: 'about', label: 'About', icon: Info },
      ]
    : [
        { id: 'profile', label: 'Profile & playback', icon: UserRound },
        { id: 'account', label: 'Account', icon: Users },
        { id: 'device', label: 'This TV', icon: MonitorPlay },
        { id: 'about', label: 'About', icon: Info },
      ];
  const [section, setSection] = useState<SectionId>('profile');

  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID="settings-screen">
        <Text variant="display" accessibilityRole="header">
          Settings
        </Text>
        <View style={styles.columns}>
          <TVFocusGuideView autoFocus style={styles.menu}>
            {sections.map((item, index) => {
              const selected = item.id === section;
              return (
                <Focusable
                  key={item.id}
                  onFocus={() => setSection(item.id)}
                  onPress={() => setSection(item.id)}
                  hasTVPreferredFocus={index === 0}
                  focusScale={1.03}
                  radius={u(16)}
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.label}
                  testID={`settings-${item.id}`}
                  contentStyle={({ focused }) => [
                    styles.menuItem,
                    { backgroundColor: focused ? colors.text : selected ? colors.surfaceElevated : 'transparent' },
                  ]}
                >
                  {({ focused }) => (
                    <>
                      <Icon icon={item.icon} size={34} color={focused ? colors.onLight : selected ? colors.text : colors.textMuted} />
                      <Text variant="title" tone={focused ? 'onLight' : selected ? 'default' : 'muted'}>
                        {item.label}
                      </Text>
                    </>
                  )}
                </Focusable>
              );
            })}
          </TVFocusGuideView>
          <View style={styles.panel}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: u(80) }}>
              {section === 'profile' ? <ProfileSection /> : null}
              {section === 'account' ? <AccountSection /> : null}
              {section === 'device' ? <DeviceSection /> : null}
              {section === 'about' ? <AboutSection /> : null}
            </ScrollView>
          </View>
        </View>
      </View>
    </FocusMemoryScope>
  );
}

function ProfileSection() {
  const router = useRouter();
  const toast = useToast();
  const { profile, isKidsProfile } = useSession();
  const update = useUpdateProfile();
  if (!profile) return null;
  const autoplay = update.isPending && update.variables?.input.autoplayNextEpisode !== undefined
    ? Boolean(update.variables.input.autoplayNextEpisode)
    : profile.autoplayNextEpisode;
  return (
    <View style={{ gap: u(32) }}>
      <View style={styles.profileCard}>
        <Avatar url={profile.avatarUrl} name={profile.name} size={128} />
        <View style={{ gap: u(8) }}>
          <Text variant="heading">{profile.name}</Text>
          {isKidsProfile ? <Badge label="KIDS" tone="brand" /> : null}
        </View>
      </View>
      <TVFocusGuideView autoFocus style={{ gap: u(16) }}>
        <Button label="Switch profile" icon={Users} onPress={() => router.push('/profiles')} style={{ alignSelf: 'flex-start' }} testID="switch-profile" />
        <ToggleRow
          label="Autoplay next episode"
          description="Start the next episode of a show automatically after a short countdown."
          value={autoplay}
          onChange={(next) =>
            update.mutate(
              { id: profile.id, input: { autoplayNextEpisode: next } },
              { onError: () => toast.show('Couldn’t save the setting. Try again.') },
            )
          }
        />
      </TVFocusGuideView>
      <InfoRow
        label="Subtitles"
        value={profile.subtitleLanguage ? `${languageName(profile.subtitleLanguage)}, when a title has them` : 'Chosen per title in the player'}
      />
      <Text variant="body" tone="subtle">
        Names, avatars, PINs and maturity settings are edited on the website, under Account → Profiles.
      </Text>
    </View>
  );
}

function AccountSection() {
  const { me } = useSession();
  const signOut = useSignOut();
  const [confirm, setConfirm] = useState(false);
  if (!me) return null;
  const ent = me.entitlements;
  return (
    <View style={{ gap: u(24) }}>
      <InfoRow label="Signed in as" value={me.user.email} />
      <InfoRow
        label="Access"
        value={
          ent.isStaff
            ? 'Server owner / administrator'
            : ent.active
              ? `${ent.planName ?? 'Active'} · up to ${formatQuality(ent.maxQuality)} · ${ent.maxStreams} ${ent.maxStreams === 1 ? 'screen' : 'screens'}`
              : 'No access — ask the server owner'
        }
      />
      <Button label="Sign out of this TV" icon={LogOut} variant="danger" onPress={() => setConfirm(true)} style={{ alignSelf: 'flex-start', marginTop: u(16) }} testID="sign-out" />
      {confirm ? (
        <Dialog onClose={() => setConfirm(false)} testID="sign-out-dialog">
          <Text variant="heading">Sign out of this TV?</Text>
          <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(16) }}>
            You’ll need a code or your password to sign in again.
          </Text>
          <View style={styles.dialogActions}>
            <Button label="Cancel" hasTVPreferredFocus onPress={() => setConfirm(false)} />
            <Button label="Sign out" icon={LogOut} variant="danger" busy={signOut.isPending} onPress={() => signOut.mutate()} testID="confirm-sign-out" />
          </View>
        </Dialog>
      ) : null}
    </View>
  );
}

function DeviceSection() {
  const server = useServer();
  const signOut = useSignOut();
  const [confirm, setConfirm] = useState(false);
  const identity = clientIdentity();
  const url = server.state.status === 'ready' ? server.state.url : '';
  const fixed = server.state.status === 'ready' && server.state.fixed;
  return (
    <View style={{ gap: u(24) }}>
      <InfoRow label="Device name" value={identity.deviceName} />
      <InfoRow label="Platform" value={tvPlatform === 'web' ? 'Browser preview' : formatPlatform(tvPlatform)} />
      <InfoRow label="App version" value={buildNumber ? `${appVersion} (${buildNumber})` : appVersion} />
      <InfoRow label="Server" value={displayHost(url)} />
      <NotSecureBadge />
      {fixed ? null : (
        <>
          <Button label="Change server" icon={Server} onPress={() => setConfirm(true)} style={{ alignSelf: 'flex-start', marginTop: u(16) }} />
          {confirm ? (
            <Dialog onClose={() => setConfirm(false)}>
              <Text variant="heading">Connect to another server?</Text>
              <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(16) }}>
                This TV will be signed out of {displayHost(url)}.
              </Text>
              <View style={styles.dialogActions}>
                <Button label="Cancel" hasTVPreferredFocus onPress={() => setConfirm(false)} />
                <Button
                  label="Sign out and change"
                  icon={Server}
                  variant="danger"
                  busy={signOut.isPending}
                  onPress={() => signOut.mutate(undefined, { onSettled: () => void server.forget() })}
                />
              </View>
            </Dialog>
          ) : null}
        </>
      )}
    </View>
  );
}

function AboutSection() {
  const info = useSystemInfo();
  const legal = useLegalInfo();
  const operator = legal.data?.operatorName ?? info.data?.name ?? brand.name;
  return (
    <View style={{ gap: u(24) }}>
      <InfoRow label={brand.name} value={`TV app ${appVersion}${info.data ? ` · server ${info.data.version}` : ''}`} />
      <InfoRow label="Service" value={legal.data?.contactEmail ? `${operator} · ${legal.data.contactEmail}` : operator} />
      {legal.data?.terms.url ? <InfoRow label="Terms of Use" value={displayUrl(legal.data.terms.url)} /> : null}
      {legal.data?.privacy.url ? <InfoRow label="Privacy Policy" value={displayUrl(legal.data.privacy.url)} /> : null}
      {brand.supportUrl ? <InfoRow label="Help" value={displayUrl(brand.supportUrl)} /> : null}
      <View style={styles.attribution}>
        <Text variant="label" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: u(1.5) }}>
          Metadata
        </Text>
        <Text variant="body" tone="muted">
          {TMDB_NOTICE}
        </Text>
        <Text variant="body" tone="muted">
          {TVDB_NOTICE}
        </Text>
      </View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <View style={styles.infoRow}>
      <Text variant="caption" tone="subtle" style={{ textTransform: 'uppercase', letterSpacing: u(1.5) }}>
        {label}
      </Text>
      <Text variant="bodyLarge" weight="medium">
        {value}
      </Text>
    </View>
  );
}

function ToggleRow({ label, description, value, onChange }: { label: string; description: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Focusable
      onPress={() => onChange(!value)}
      focusScale={1.02}
      radius={u(16)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      accessibilityHint={description}
      contentStyle={({ focused }) => [styles.toggleRow, { backgroundColor: focused ? colors.surfaceHover : colors.surface }]}
    >
      <View style={{ flex: 1, gap: u(6) }}>
        <Text variant="title">{label}</Text>
        <Text variant="body" tone="muted">
          {description}
        </Text>
      </View>
      <View style={[styles.switchTrack, { backgroundColor: value ? colors.primaryFill : colors.progressTrack }]}>
        <View style={[styles.switchThumb, { alignSelf: value ? 'flex-end' : 'flex-start' }]} />
      </View>
    </Focusable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingLeft: u(CONTENT_LEFT), paddingTop: u(72), paddingRight: u(96), backgroundColor: colors.background },
  columns: { flex: 1, flexDirection: 'row', gap: u(72), marginTop: u(40) },
  menu: { width: u(460), gap: u(10) },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: u(22), height: u(84), paddingHorizontal: u(24), borderRadius: u(16) },
  panel: { flex: 1, borderLeftWidth: u(2), borderLeftColor: colors.border, paddingLeft: u(72) },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: u(32) },
  infoRow: { gap: u(6) },
  attribution: { gap: u(12), marginTop: u(24), padding: u(28), borderRadius: u(16), backgroundColor: colors.surface },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: u(32), padding: u(28), borderRadius: u(16), width: u(980) },
  switchTrack: { width: u(88), height: u(48), borderRadius: u(24), padding: u(6) },
  switchThumb: { width: u(36), height: u(36), borderRadius: u(18), backgroundColor: colors.text },
  dialogActions: { flexDirection: 'row', gap: u(24), marginTop: u(40) },
});
