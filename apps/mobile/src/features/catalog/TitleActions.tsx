import { useRateTitle, useSetInMyList } from '@viaucloudy/app-core';
import type { TitleRating } from '@viaucloudy/contracts';
import { Check, Heart, Plus, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type PressableStateCallbackType } from 'react-native';
import { Text } from '../../ui/Text';
import { colors } from '../../ui/theme';

type WebPressState = PressableStateCallbackType & { focused?: boolean; hovered?: boolean };

function Action({
  icon: Icon,
  label,
  onPress,
  active,
  accessibilityLabel,
  fill,
}: {
  icon: typeof Plus;
  label: string;
  onPress(): void;
  active?: boolean;
  accessibilityLabel: string;
  fill?: boolean;
}) {
  const tint = active ? colors.primaryHover : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: !!active }}
      onPress={onPress}
      hitSlop={6}
      style={(state) => {
        const { pressed, focused } = state as WebPressState;
        return [styles.action, pressed && styles.pressed, focused && styles.focused];
      }}
    >
      <Icon size={24} color={tint} fill={active && fill ? tint : 'none'} strokeWidth={2} />
      <Text
        variant="caption"
        style={{ color: active ? colors.primaryHover : colors.textMuted }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** My List toggle + thumbs down / up / love (optimistic, shared cache with every listing). */
export function TitleActions({
  titleId,
  title,
  inMyList,
  rating,
  compact = false,
}: {
  titleId: string;
  title: string;
  inMyList: boolean;
  rating: TitleRating | null;
  compact?: boolean;
}) {
  const myList = useSetInMyList();
  const rate = useRateTitle();
  const setRating = (value: TitleRating) => rate.mutate({ titleId, rating: rating === value ? null : value });
  return (
    <View style={[styles.row, compact && styles.compact]}>
      <Action
        icon={inMyList ? Check : Plus}
        label="My List"
        active={inMyList}
        accessibilityLabel={inMyList ? `Remove ${title} from My List` : `Add ${title} to My List`}
        onPress={() => myList.mutate({ titleId, inMyList: !inMyList })}
      />
      <Action
        icon={ThumbsDown}
        label="Not for me"
        active={rating === 'down'}
        fill
        accessibilityLabel={rating === 'down' ? 'Remove rating “Not for me”' : 'Rate: not for me'}
        onPress={() => setRating('down')}
      />
      <Action
        icon={ThumbsUp}
        label="I like this"
        active={rating === 'up'}
        fill
        accessibilityLabel={rating === 'up' ? 'Remove rating “I like this”' : 'Rate: I like this'}
        onPress={() => setRating('up')}
      />
      <Action
        icon={Heart}
        label="Love this"
        active={rating === 'love'}
        fill
        accessibilityLabel={rating === 'love' ? 'Remove rating “Love this”' : 'Rate: love this'}
        onPress={() => setRating('love')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-around', gap: 4 },
  compact: { justifyContent: 'flex-start', gap: 16 },
  action: {
    minWidth: 64,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  pressed: { opacity: 0.7 },
  focused: { borderColor: colors.focusRing },
});
