import { X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { Text } from './Text';
import { colors, radii } from './theme';

export interface SheetProps {
  visible: boolean;
  title: string;
  onClose(): void;
  children: ReactNode;
  /** Max width on tablets / landscape (the sheet is centred). */
  maxWidth?: number;
}

/** A bottom sheet (centred dialog on wide screens) with a title and a close button. */
export function Sheet({ visible, title, onClose, children, maxWidth = 560 }: SheetProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        {/* Tapping outside closes; screen readers and keyboards use the Close button (or Escape / back). */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessible={false}
          focusable={false}
          importantForAccessibility="no"
          accessibilityElementsHidden
        />
        <View
          style={[styles.sheet, { maxWidth, paddingBottom: Math.max(insets.bottom, 16) }]}
          accessibilityViewIsModal
          aria-modal
          role="dialog"
          aria-label={title}
        >
          <View style={styles.header}>
            <Text variant="heading" style={styles.title}>
              {title}
            </Text>
            <IconButton icon={X} label="Close" onPress={onClose} />
          </View>
          <ScrollView contentContainerStyle={styles.body} bounces={false}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 8,
    paddingTop: 8,
    minHeight: 56,
  },
  title: { flex: 1 },
  body: { paddingHorizontal: 20, paddingBottom: 8, gap: 4 },
});
