import { useApi, usePerson } from '@viaucloudy/app-core';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PosterGrid, PosterGridSkeleton } from '../../features/catalog/PosterGrid';
import { useAppLayout } from '../../lib/layout';
import { routes } from '../../lib/routes';
import { imageWidthFor } from '../../ui/Artwork';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

/** A cast or crew member and the titles with them this profile may watch. */
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const api = useApi();
  const person = usePerson(typeof id === 'string' ? id : null);
  const data = person.data;
  const photo = data?.profileImage ? api.image(data.profileImage, imageWidthFor(96)) : null;

  return (
    <View style={styles.screen}>
      <ScreenHeader title={data?.name ?? ''} fallback={routes.home} />
      {person.isError && !data ? (
        <ErrorState error={person.error} onRetry={() => void person.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32, gap: 20, paddingTop: 20 }}>
          <View style={[styles.header, { paddingHorizontal: layout.gutter }]}>
            <View style={styles.photo}>
              {photo ? (
                <Image
                  source={{ uri: photo }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  accessible={false}
                />
              ) : null}
            </View>
            {data ? (
              <View style={{ flex: 1, gap: 4 }}>
                <Text variant="display" accessibilityRole="header">
                  {data.name}
                </Text>
                <Text tone="muted">
                  {data.titles.length} title{data.titles.length === 1 ? '' : 's'} to watch
                </Text>
              </View>
            ) : (
              <View style={{ flex: 1, gap: 8 }}>
                <Skeleton style={{ width: '60%', height: 28 }} />
                <Skeleton style={{ width: '30%', height: 14 }} />
              </View>
            )}
          </View>
          {data ? <PosterGrid items={data.titles} /> : <PosterGridSkeleton count={6} />}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  photo: {
    width: 96,
    height: 96,
    borderRadius: 48,
    overflow: 'hidden',
    backgroundColor: colors.surfaceElevated,
  },
});
