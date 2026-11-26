'use client';

import { CloudOff, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { describeError } from '@/lib/errors';
import { Button } from './button';
import { EmptyState } from './empty-state';

export interface ErrorStateProps {
  /** The thrown error (ApiError, network TypeError …) — turned into a friendly message. */
  error?: unknown;
  title?: ReactNode;
  /** Overrides the message derived from `error`. */
  description?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  /** Extra actions next to "Try again". */
  action?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** Failed-to-load panel with a retry button. */
export function ErrorState({
  error,
  title = 'Something went wrong',
  description,
  onRetry,
  retrying,
  action,
  size,
  className,
}: ErrorStateProps) {
  const message = description ?? describeError(error).message;
  return (
    <div role="alert" className={className}>
      <EmptyState
        size={size}
        icon={<CloudOff aria-hidden="true" />}
        title={title}
        description={message}
        action={
          onRetry || action ? (
            <>
              {onRetry && (
                <Button
                  variant="secondary"
                  onClick={onRetry}
                  loading={retrying}
                  leftIcon={<RefreshCw aria-hidden="true" />}
                >
                  Try again
                </Button>
              )}
              {action}
            </>
          ) : undefined
        }
      />
    </div>
  );
}
