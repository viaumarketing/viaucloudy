import { errorCode, isApiError } from '@viaucloudy/app-core';
import type { LucideIcon } from 'lucide-react-native';
import { CloudOff, RefreshCw, SearchX } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button } from './Button';
import { Icon } from './Icon';
import { Text } from './Text';
import { colors, u } from './theme';

export function Spinner({ size = 'large' }: { size?: 'small' | 'large' }) {
  return <ActivityIndicator color={colors.primary} size={size} />;
}

/** Centered spinner with an optional caption (full screen while a screen's first data loads). */
export function LoadingState({ label, style }: { label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.center, style]} accessibilityRole="progressbar" accessibilityLabel={label ?? 'Loading'}>
      <Spinner />
      {label ? (
        <Text variant="body" tone="muted" style={{ marginTop: u(24) }}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

export interface MessageStateProps {
  icon?: LucideIcon;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionIcon?: LucideIcon;
  /** Focus the action when the state appears. */
  focusAction?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Empty / error states: an icon, a headline, one sentence and (optionally) one action. */
export function MessageState({
  icon = SearchX,
  title,
  message,
  actionLabel,
  onAction,
  actionIcon,
  focusAction,
  style,
}: MessageStateProps) {
  return (
    <View style={[styles.center, style]}>
      <View style={styles.iconCircle}>
        <Icon icon={icon} size={56} color={colors.textMuted} />
      </View>
      <Text variant="heading" align="center" style={{ marginTop: u(28) }}>
        {title}
      </Text>
      {message ? (
        <Text variant="body" tone="muted" align="center" style={{ marginTop: u(12), maxWidth: u(900) }}>
          {message}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          icon={actionIcon}
          onPress={onAction}
          variant="primary"
          hasTVPreferredFocus={focusAction}
          style={{ marginTop: u(36) }}
        />
      ) : null}
    </View>
  );
}

/** What went wrong, in words for a viewer (never an error code). */
const OFFLINE = {
  title: 'Can’t reach the server',
  message: 'Check that the TV is online and the media server is running, then try again.',
};

const GENERIC = { title: 'Something went wrong', message: 'Try again. If it keeps happening, restart the app.' };

export function describeError(error: unknown): { title: string; message: string } {
  // fetch() rejects with a TypeError when the request never got an answer (offline, DNS, server down).
  if (!isApiError(error)) return error instanceof TypeError ? OFFLINE : GENERIC;
  if (error.status === 0 || errorCode(error) === 'network') return OFFLINE;
  if (error.status === 404) return { title: 'Not available', message: 'This title is no longer in the library, or not on this profile.' };
  if (error.status === 429) return { title: 'Slow down a little', message: 'Too many requests. Wait a moment, then try again.' };
  if (error.status >= 500) return { title: 'The server had a problem', message: 'It may be restarting. Try again in a minute.' };
  return GENERIC;
}

export function ErrorState({ error, onRetry, style, focusAction = true }: { error: unknown; onRetry?: () => void; style?: StyleProp<ViewStyle>; focusAction?: boolean }) {
  const { title, message } = describeError(error);
  return (
    <MessageState
      icon={CloudOff}
      title={title}
      message={message}
      actionLabel={onRetry ? 'Try again' : undefined}
      actionIcon={RefreshCw}
      onAction={onRetry}
      focusAction={focusAction}
      style={style}
    />
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: u(48),
  },
  iconCircle: {
    width: u(120),
    height: u(120),
    borderRadius: u(60),
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
