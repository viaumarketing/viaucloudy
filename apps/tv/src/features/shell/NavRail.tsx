import { useSession } from '@viaucloudy/app-core';
import { LinearGradient } from 'expo-linear-gradient';
import { usePathname, useRouter } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import { Bookmark, Clapperboard, House, Search, Settings, Tv } from 'lucide-react-native';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { focusElement } from '../../tv/engine';
import { Focusable } from '../../tv/Focusable';
import { TVFocusGuideView } from '../../tv/primitives';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { Mark } from '../../ui/Logo';
import { Text } from '../../ui/Text';
import { colors, RAIL_WIDTH, u } from '../../ui/theme';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

/** Sections of the navigation rail; Kids profiles get a simpler set. */
export function navItems(kids: boolean): NavItem[] {
  return kids
    ? [
        { path: '/search', label: 'Search', icon: Search },
        { path: '/home', label: 'Home', icon: House },
        { path: '/my-list', label: 'My List', icon: Bookmark },
        { path: '/settings', label: 'Settings', icon: Settings },
      ]
    : [
        { path: '/search', label: 'Search', icon: Search },
        { path: '/home', label: 'Home', icon: House },
        { path: '/shows', label: 'Shows', icon: Tv },
        { path: '/movies', label: 'Movies', icon: Clapperboard },
        { path: '/my-list', label: 'My List', icon: Bookmark },
        { path: '/settings', label: 'Settings', icon: Settings },
      ];
}

interface RailContextValue {
  railFocused: boolean;
  focusRail(): void;
}

const RailContext = createContext<RailContextValue>({ railFocused: false, focusRail: () => undefined });
export const useRail = () => useContext(RailContext);

/**
 * The left navigation rail of the browse screens: icons only while browsing, expanding with labels over a
 * scrim when focus moves onto it. Entering the rail lands on the current section.
 */
export function RailProvider({ children }: { children: (rail: ReactNode) => ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { profile, isKidsProfile } = useSession();
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef<unknown>(null);
  const [currentNode, setCurrentNode] = useState<unknown>(null);
  const activeRef = useCallback((node: unknown) => {
    current.current = node;
    setCurrentNode(node);
  }, []);
  const expanded = focusedPath !== null;
  const width = useRef(new Animated.Value(0)).current;

  const setExpanded = useCallback(
    (value: boolean) => {
      Animated.timing(width, { toValue: value ? 1 : 0, duration: 180, useNativeDriver: false }).start();
    },
    [width],
  );

  const onItemFocus = (path: string) => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    if (focusedPath === null) setExpanded(true);
    setFocusedPath(path);
  };
  const onItemBlur = () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => {
      setFocusedPath(null);
      setExpanded(false);
    }, 60);
  };

  const focusRail = useCallback(() => {
    focusElement(current.current);
  }, []);

  const items = navItems(isKidsProfile);
  const active = items.find((item) => pathname === item.path)?.path ?? '/home';

  const rail = (
    <View style={styles.rail} pointerEvents="box-none">
      {/* Rows scroll under the collapsed rail: fade them out behind it. */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(7,9,15,1)', 'rgba(7,9,15,0.92)', 'rgba(7,9,15,0)']}
        locations={[0, 0.7, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={[styles.strip, { width: u(RAIL_WIDTH + 44) }]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.scrim,
          { opacity: width, width: width.interpolate({ inputRange: [0, 1], outputRange: [u(RAIL_WIDTH), u(1100)] }) },
        ]}
      >
        <LinearGradient
          colors={['rgba(7,9,15,1)', 'rgba(7,9,15,0.97)', 'rgba(7,9,15,0.75)', 'rgba(7,9,15,0)']}
          locations={[0, 0.38, 0.62, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      {/* Entering the rail always lands on the current section; Up / Down / Left never leave it (cards scrolled
          out of view to the left of a row must not be reachable from here). */}
      <TVFocusGuideView
        destinations={currentNode ? [currentNode as never] : undefined}
        trapFocusUp
        trapFocusDown
        trapFocusLeft
        style={styles.items}
        testID="nav-rail"
      >
        <View style={styles.brand}>
          <Mark size={56} />
        </View>
        <Focusable
          onPress={() => router.push('/profiles')}
          onFocus={() => onItemFocus('/profiles')}
          onBlur={onItemBlur}
          focusScale={1.08}
          radius={u(16)}
          ring={false}
          accessibilityLabel={`Switch profile, current profile ${profile?.name ?? ''}`}
          testID="nav-profile"
          contentStyle={styles.item}
        >
          {({ focused }) => (
            <>
              <View style={[styles.avatarRing, { borderColor: focused ? colors.focusRing : 'transparent' }]}>
                <Avatar url={profile?.avatarUrl} name={profile?.name ?? '?'} size={56} radius={14} />
              </View>
              {expanded ? (
                <Text variant="title" tone={focused ? 'default' : 'muted'} numberOfLines={1} style={styles.label}>
                  {profile?.name ?? 'Profile'}
                </Text>
              ) : null}
            </>
          )}
        </Focusable>
        <View style={styles.sections}>
          {items.map((item) => {
            const isActive = item.path === active;
            return (
              <Focusable
                key={item.path}
                ref={isActive ? activeRef : undefined}
                onPress={() => {
                  if (!isActive) router.replace(item.path as never);
                }}
                onFocus={() => onItemFocus(item.path)}
                onBlur={onItemBlur}
                focusScale={1.04}
                radius={u(16)}
                accessibilityLabel={item.label}
                accessibilityState={{ selected: isActive }}
                testID={`nav-${item.path.slice(1)}`}
                contentStyle={({ focused }) => [
                  styles.item,
                  styles.sectionItem,
                  { backgroundColor: focused ? colors.text : 'transparent' },
                ]}
                ring={false}
              >
                {({ focused }) => (
                  <>
                    <Icon
                      icon={item.icon}
                      size={40}
                      color={focused ? colors.onLight : isActive ? colors.text : colors.textSubtle}
                      strokeWidth={isActive ? 2.75 : 2.25}
                    />
                    {expanded ? (
                      <Text
                        variant="title"
                        weight={isActive ? 'bold' : 'semibold'}
                        tone={focused ? 'onLight' : isActive ? 'default' : 'muted'}
                        numberOfLines={1}
                        style={styles.label}
                      >
                        {item.label}
                      </Text>
                    ) : null}
                    {isActive && !focused ? <View style={styles.activeDot} /> : null}
                  </>
                )}
              </Focusable>
            );
          })}
        </View>
        {isKidsProfile ? (
          <View style={styles.kidsTag}>
            <Text variant="caption" weight="bold" tone="highlight">
              KIDS
            </Text>
          </View>
        ) : null}
      </TVFocusGuideView>
    </View>
  );

  const value = useMemo(() => ({ railFocused: expanded, focusRail }), [expanded, focusRail]);
  return <RailContext.Provider value={value}>{children(rail)}</RailContext.Provider>;
}

const styles = StyleSheet.create({
  rail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    ...(Platform.OS === 'web' ? { zIndex: 10 } : {}),
  },
  strip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  scrim: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  items: {
    flex: 1,
    paddingTop: u(54),
    paddingBottom: u(54),
    paddingLeft: u(28),
    paddingRight: u(28),
    gap: u(10),
  },
  brand: { height: u(72), justifyContent: 'center', paddingLeft: u(10), marginBottom: u(28) },
  sections: { flex: 1, justifyContent: 'center', gap: u(10) },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(24),
    minHeight: u(72),
    paddingHorizontal: u(14),
    borderRadius: u(16),
  },
  sectionItem: { minWidth: u(76) },
  avatarRing: { borderWidth: u(4), borderRadius: u(20), padding: u(2) },
  label: { minWidth: u(220) },
  activeDot: {
    position: 'absolute',
    left: u(-12),
    width: u(6),
    height: u(32),
    borderRadius: u(3),
    backgroundColor: colors.primary,
  },
  kidsTag: { paddingLeft: u(14) },
});
