import type { ReactNode } from 'react';
import { Modal, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useBackHandler } from '../tv/back';
import { TVFocusGuideView } from '../tv/primitives';
import { colors, u } from './theme';

/**
 * A modal layer for the remote, over the whole screen wherever it is rendered (a Modal: its own window on
 * Android TV / tvOS, a portal on the web). It dims the screen, keeps focus inside (trapFocus on every side; the
 * browser preview's engine scopes arrows to the topmost `data-tv-layer`) and closes on Back / Menu.
 */
export function Dialog({
  children,
  onClose,
  style,
  testID,
  placement = 'center',
}: {
  children: ReactNode;
  onClose: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** `right`: a full-height side panel (track menus). */
  placement?: 'center' | 'right';
}) {
  useBackHandler(() => {
    onClose();
    return true;
  });
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} supportedOrientations={['landscape']}>
    <View
      style={[StyleSheet.absoluteFill, styles.scrim, placement === 'right' && styles.right]}
      accessibilityViewIsModal
      {...({ dataSet: { tvLayer: 'true' } } as object)}
    >
      <TVFocusGuideView
        autoFocus
        trapFocusUp
        trapFocusDown
        trapFocusLeft
        trapFocusRight
        style={[placement === 'right' ? styles.panel : styles.card, style]}
        testID={testID}
      >
        {children}
      </TVFocusGuideView>
    </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  right: {
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    backgroundColor: 'rgba(7,9,15,0.5)',
  },
  card: {
    minWidth: u(720),
    maxWidth: u(1200),
    padding: u(56),
    borderRadius: u(28),
    backgroundColor: colors.surface,
    borderWidth: u(2),
    borderColor: colors.borderStrong,
  },
  panel: {
    width: u(640),
    height: '100%',
    paddingHorizontal: u(48),
    paddingVertical: u(64),
    backgroundColor: colors.surface,
    borderLeftWidth: u(2),
    borderLeftColor: colors.border,
  },
});
