import { useSession } from '@viaucloudy/app-core';
import { Tabs } from 'expo-router/js-tabs';
import { Clapperboard, House, Search } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ProfileAvatar } from '../../features/profiles/ProfileAvatar';
import { useAppLayout } from '../../lib/layout';
import { colors, fonts } from '../../ui/theme';

/**
 * Bottom tabs: Home, New & Hot, Search and the profile tab (My List + settings). Kids profiles get a simpler
 * set (no New & Hot) and a yellow accent.
 */
export default function TabsLayout() {
  const { profile, isKidsProfile } = useSession();
  const layout = useAppLayout();
  const insets = useSafeAreaInsets();
  const accent = isKidsProfile ? colors.highlight : colors.text;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: accent,
        tabBarInactiveTintColor: colors.textSubtle,
        // Labels under the icons (phones) need a little more than the default 49 pt for Inter at 11 pt with
        // its line height (otherwise the descenders are cut); tablets put them beside the icon.
        tabBarStyle: [styles.bar, !layout.isTablet && { height: TAB_BAR_HEIGHT + insets.bottom }],
        tabBarLabelStyle: styles.label,
        tabBarLabelPosition: layout.isTablet ? 'beside-icon' : 'below-icon',
        sceneStyle: { backgroundColor: colors.background },
        animation: 'fade',
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, size }) => <House color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="new"
        options={{
          title: 'New & Hot',
          href: isKidsProfile ? null : undefined,
          tabBarIcon: ({ color, size }) => <Clapperboard color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Search',
          tabBarIcon: ({ color, size }) => <Search color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="me"
        options={{
          title: 'My List',
          tabBarAccessibilityLabel: `My List and settings${profile ? `, ${profile.name}` : ''}`,
          tabBarIcon: ({ focused, size }) =>
            profile ? (
              <View style={[styles.avatar, focused && { borderColor: accent }]}>
                <ProfileAvatar profile={profile} size={size - 2} />
              </View>
            ) : null,
        }}
      />
    </Tabs>
  );
}

const TAB_BAR_HEIGHT = 56;

const styles = StyleSheet.create({
  bar: {
    backgroundColor: 'rgba(7,9,15,0.97)',
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  label: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14 },
  avatar: { borderRadius: 7, borderWidth: 1.5, borderColor: 'transparent', overflow: 'hidden' },
});
