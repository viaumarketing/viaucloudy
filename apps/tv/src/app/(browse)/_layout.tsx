import { Slot, usePathname, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { RailProvider, useRail } from '../../features/shell/NavRail';
import { HOME_PATH } from '../../lib/gate';
import { useBackHandler } from '../../tv/back';
import { colors } from '../../ui/theme';

/** Home, Shows, Movies, My List, Search and Settings share the navigation rail. */
export default function BrowseLayout() {
  return (
    <RailProvider>
      {(rail) => (
        <View style={styles.root}>
          <View style={styles.content}>
            <Slot />
          </View>
          {rail}
          <BrowseBack />
        </View>
      )}
    </RailProvider>
  );
}

/**
 * Back on a browse screen: first to the navigation rail, then (from another section) to Home; Back on Home's
 * rail leaves the app (Android) / goes to the Apple TV home screen (the Menu key is released there).
 */
function BrowseBack() {
  const router = useRouter();
  const pathname = usePathname();
  const { railFocused, focusRail } = useRail();
  const atRoot = pathname === HOME_PATH && railFocused;
  useBackHandler(() => {
    if (!railFocused) {
      focusRail();
      return true;
    }
    if (pathname !== HOME_PATH) {
      router.replace(HOME_PATH);
      return true;
    }
    return false;
  }, !atRoot);
  return null;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1 },
});
