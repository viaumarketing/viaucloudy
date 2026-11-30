import { usePerson } from '@viaucloudy/app-core';
import type { RowItem } from '@viaucloudy/contracts';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { FocusMemoryScope } from '../../tv/focusMemory';
import { Artwork } from '../../ui/Artwork';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Skeleton';
import { ErrorState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';
import { CardGrid } from '../browse/CardGrid';
import { useMyListToggle } from '../browse/useMyListToggle';

/** A person's titles (GET /people/{id}). */
export function PersonScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const person = usePerson(typeof params.id === 'string' ? params.id : null);
  const open = useCallback((item: RowItem) => router.push(`/title/${item.id}`), [router]);
  const toggleMyList = useMyListToggle();

  if (person.isError && !person.data) {
    return (
      <View style={styles.screen}>
        <ErrorState error={person.error} onRetry={() => void person.refetch()} />
        <Button label="Back" icon={ArrowLeft} variant="ghost" onPress={() => router.back()} style={styles.back} />
      </View>
    );
  }
  const data = person.data;
  return (
    <FocusMemoryScope>
      <View style={styles.screen} testID="person-screen">
        <View style={styles.header}>
          {data ? (
            data.profileImage ? (
              <View style={styles.photo}>
                <Artwork imageKey={data.profileImage} width={185} style={StyleSheet.absoluteFill} />
              </View>
            ) : (
              <Avatar name={data.name} size={150} radius={75} />
            )
          ) : (
            <Skeleton style={styles.photo} />
          )}
          <View>
            {data ? <Text variant="display">{data.name}</Text> : <Skeleton style={{ width: u(420), height: u(56), borderRadius: u(10) }} />}
            <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(8) }}>
              {data ? `${data.titles.length} ${data.titles.length === 1 ? 'title' : 'titles'} in the library` : ' '}
            </Text>
          </View>
        </View>
        {data ? <CardGrid items={data.titles} columns={5} onPressItem={open} onLongPressItem={toggleMyList} preferFirst testID="person-titles" /> : null}
      </View>
    </FocusMemoryScope>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingLeft: safe.x + u(24), paddingRight: safe.x, paddingTop: safe.y + u(24), backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: u(36), marginBottom: u(24) },
  photo: { width: u(150), height: u(150), borderRadius: u(75), overflow: 'hidden' },
  back: { position: 'absolute', top: safe.y, left: safe.x },
});
