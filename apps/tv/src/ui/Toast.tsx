import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { colors, u } from './theme';

interface ToastContextValue {
  show(message: string): void;
}

const ToastContext = createContext<ToastContextValue>({ show: () => undefined });
export const useToast = () => useContext(ToastContext);

/** Short confirmations ("Added to My List") at the bottom of the screen; never focusable. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(
    (next: string) => {
      setMessage(next);
      if (timer.current) clearTimeout(timer.current);
      Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: Platform.OS !== 'web' }).start();
      timer.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 240, useNativeDriver: Platform.OS !== 'web' }).start(() => setMessage(null));
      }, 2600);
    },
    [opacity],
  );

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const value = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {message ? (
        <View pointerEvents="none" style={styles.host}>
          <Animated.View style={[styles.toast, { opacity }]} accessibilityLiveRegion="polite" accessibilityRole="alert">
            <Text variant="title" weight="semibold">
              {message}
            </Text>
          </Animated.View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, bottom: u(72), alignItems: 'center' },
  toast: {
    paddingHorizontal: u(36),
    paddingVertical: u(18),
    borderRadius: u(999),
    backgroundColor: colors.surfaceElevated,
    borderWidth: u(2),
    borderColor: colors.borderStrong,
  },
});
