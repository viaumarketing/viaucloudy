import type { LucideIcon } from 'lucide-react-native';
import { CloudOff, RefreshCw } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { isApiError } from '@viaucloudy/app-core';
import { Button } from './Button';
import { Text } from './Text';
import { colors } from './theme';

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  body?: string;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({ icon: Icon, title, body, action, style }: EmptyStateProps) {
  return (
    <View style={[styles.center, style]}>
      {Icon ? (
        <View style={styles.iconWrap}>
          <Icon size={30} color={colors.textMuted} strokeWidth={1.75} />
        </View>
      ) : null}
      <Text variant="heading" align="center">
        {title}
      </Text>
      {body ? (
        <Text tone="muted" align="center" style={styles.body}>
          {body}
        </Text>
      ) : null}
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

/** Human copy for a failed request: offline vs. server problem. */
export function describeError(error: unknown): { title: string; body: string } {
  if (isApiError(error)) {
    if (error.status === 404) return { title: 'Not available', body: 'This page is no longer available.' };
    if (error.status >= 500)
      return { title: 'The server had a problem', body: 'Please try again in a moment.' };
    return { title: 'Something went wrong', body: error.message };
  }
  return { title: 'Can’t reach the server', body: 'Check your connection and try again.' };
}

export function ErrorState({
  error,
  onRetry,
  style,
}: {
  error: unknown;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { title, body } = describeError(error);
  return (
    <EmptyState
      icon={CloudOff}
      title={title}
      body={body}
      style={style}
      action={
        onRetry ? <Button label="Try again" icon={RefreshCw} variant="secondary" onPress={onRetry} /> : null
      }
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8 },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  body: { maxWidth: 360 },
  action: { marginTop: 16 },
});
