import { useRouter } from 'expo-router';
import { House } from 'lucide-react-native';
import { View } from 'react-native';
import { MessageState } from '../ui/States';
import { colors } from '../ui/theme';

export default function NotFound() {
  const router = useRouter();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MessageState
        title="This page doesn’t exist"
        message="The link may be out of date."
        actionLabel="Go Home"
        actionIcon={House}
        onAction={() => router.replace('/home')}
        focusAction
      />
    </View>
  );
}
