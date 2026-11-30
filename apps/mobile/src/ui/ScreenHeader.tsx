import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { Text } from './Text';
import { colors } from './theme';

/** Back button + title for pushed screens (settings, person). */
export function ScreenHeader({
  title,
  right,
  fallback = '/',
}: {
  title: string;
  right?: ReactNode;
  fallback?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        <IconButton
          icon={ChevronLeft}
          label="Back"
          size={26}
          onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
        />
        <Text variant="heading" numberOfLines={1} style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <View style={styles.right}>{right}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, gap: 4 },
  title: { flex: 1 },
  right: { minWidth: 44, alignItems: 'flex-end' },
});
