import { useSession } from '@viaucloudy/app-core';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { Logo } from '../../ui/Logo';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';
import { ProfileAvatar } from '../profiles/ProfileAvatar';

/**
 * Floating top bar of the browse screens: brand mark, optional filters and the profile avatar (switch profile).
 * Over artwork it fades from a gradient to a solid bar as the page scrolls (`scrollY`).
 */
export function TopBar({
  title,
  children,
  scrollY,
  overlay = false,
}: {
  title?: string;
  children?: ReactNode;
  scrollY?: Animated.Value;
  overlay?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const { profile, isKidsProfile } = useSession();
  const solid = scrollY
    ? scrollY.interpolate({ inputRange: [0, 120], outputRange: [0, 1], extrapolate: 'clamp' })
    : 1;

  return (
    <View style={[overlay ? styles.overlay : null, { paddingTop: insets.top }]}>
      {overlay ? (
        <LinearGradient
          colors={['rgba(7,9,15,0.85)', 'rgba(7,9,15,0)']}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.solid, { opacity: solid }]}
      />
      <View style={[styles.bar, { paddingHorizontal: layout.gutter }]}>
        <View style={styles.brand}>
          <Logo variant={layout.isTablet ? 'full' : 'mark'} height={layout.isTablet ? 26 : 30} />
          {isKidsProfile ? (
            <View style={styles.kids}>
              <Text variant="label" style={styles.kidsText}>
                Kids
              </Text>
            </View>
          ) : title ? (
            <Text variant="title" accessibilityRole="header">
              {title}
            </Text>
          ) : null}
        </View>
        {profile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Switch profile, current profile ${profile.name}`}
            hitSlop={8}
            onPress={() => router.push(routes.profiles)}
          >
            <ProfileAvatar profile={profile} size={30} />
          </Pressable>
        ) : null}
      </View>
      {children ? <View style={[styles.extra, { paddingHorizontal: layout.gutter }]}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  solid: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kids: { backgroundColor: colors.highlight, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
  kidsText: { color: colors.onHighlight },
  extra: { flexDirection: 'row', gap: 8, paddingBottom: 10 },
});
