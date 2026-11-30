import { useApi } from '@viaucloudy/app-core';
import type { Profile } from '@viaucloudy/contracts';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { Text } from '../../ui/Text';
import { colors, radii } from '../../ui/theme';

/** A profile's avatar (server SVG), with the first letter as fallback. */
export function ProfileAvatar({
  profile,
  size,
}: {
  profile: Pick<Profile, 'name' | 'avatarUrl'>;
  size: number;
}) {
  const api = useApi();
  const uri = profile.avatarUrl ? api.absolute(profile.avatarUrl) : null;
  return (
    <View
      style={[styles.frame, { width: size, height: size, borderRadius: size > 60 ? radii.lg : radii.md }]}
    >
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
      ) : (
        <Text variant="title" style={{ fontSize: size * 0.42, lineHeight: size * 0.5 }}>
          {profile.name.slice(0, 1).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
