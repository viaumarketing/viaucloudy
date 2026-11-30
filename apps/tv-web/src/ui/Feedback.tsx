import { AlertTriangle, type LucideIcon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

export function Spinner({ small = false, label = 'Loading' }: { small?: boolean; label?: string }) {
  return <div className={small ? 'spinner spinner-sm' : 'spinner'} role="status" aria-label={label} />;
}

export function Skeleton({ width, height, radius, style }: { width: number | string; height: number; radius?: number; style?: CSSProperties }) {
  return <div className="skeleton" aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}

export function ProgressBar({ value, className, label }: { value: number; className?: string; label?: string }) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div
      className={`progress ${className ?? ''}`}
      role="progressbar"
      aria-label={label ?? 'Watched'}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
    >
      <span style={{ width: '100%', transform: `scaleX(${clamped})` }} />
    </div>
  );
}

/** Centred full-screen state: loading, empty or error, with optional actions. */
export function ScreenState({
  icon: Icon = AlertTriangle,
  title,
  message,
  actions,
  loading = false,
  testId,
}: {
  icon?: LucideIcon;
  title?: string;
  message?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  testId?: string;
}) {
  return (
    <div className="state" data-testid={testId} role={loading ? undefined : 'alert'}>
      {loading ? (
        <Spinner />
      ) : (
        <div className="state-icon" aria-hidden="true">
          <Icon strokeWidth={2} />
        </div>
      )}
      {title ? <h2 className="t-h2">{title}</h2> : null}
      {message ? <div className="t-body-lg t-muted">{message}</div> : null}
      {actions ? <div className="state-actions">{actions}</div> : null}
    </div>
  );
}
