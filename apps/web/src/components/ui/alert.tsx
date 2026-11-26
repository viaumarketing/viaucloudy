import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type AlertVariant = 'info' | 'success' | 'warning' | 'danger';

const STYLES: Record<AlertVariant, { box: string; icon: ReactNode }> = {
  info: {
    box: 'border-primary/30 bg-primary/10',
    icon: <Info className="text-primary-hover" aria-hidden="true" />,
  },
  success: {
    box: 'border-success/30 bg-success/10',
    icon: <CircleCheck className="text-success" aria-hidden="true" />,
  },
  warning: {
    box: 'border-warning/30 bg-warning/10',
    icon: <TriangleExclamationPoint className="text-warning" aria-hidden="true" />,
  },
  danger: {
    box: 'border-danger/35 bg-danger/10',
    icon: <CircleExclamationPoint className="text-danger" aria-hidden="true" />,
  },
};

export interface AlertProps extends Omit<ComponentProps<'div'>, 'title'> {
  variant?: AlertVariant;
  title?: ReactNode;
  /** Optional trailing action (button / link). */
  action?: ReactNode;
}

/** Inline notice. Danger alerts are announced immediately (`role="alert"`), others politely (`role="status"`). */
export function Alert({ variant = 'info', title, action, className, children, ...props }: AlertProps) {
  const style = STYLES[variant];
  return (
    <div
      role={variant === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-3 rounded-lg border p-3.5 text-sm [&>svg]:mt-0.5 [&>svg]:size-4.5 [&>svg]:shrink-0',
        style.box,
        className,
      )}
      {...props}
    >
      {style.icon}
      <div className="grid flex-1 gap-0.5">
        {title && <p className="font-semibold text-fg">{title}</p>}
        {children && (
          <div className="text-muted [&_a]:font-medium [&_a]:text-fg [&_a]:underline">{children}</div>
        )}
      </div>
      {action}
    </div>
  );
}
