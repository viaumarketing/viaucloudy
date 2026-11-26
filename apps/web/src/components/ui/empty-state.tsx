import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Primary call to action (button or link). */
  action?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** "Nothing here yet" panel with an optional call to action. */
export function EmptyState({ icon, title, description, action, size = 'md', className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'sm' ? 'gap-2 py-8' : size === 'lg' ? 'gap-4 py-24' : 'gap-3 py-16',
        className,
      )}
    >
      {icon && (
        <div className="mb-1 flex size-14 items-center justify-center rounded-2xl bg-white/5 text-muted ring-1 ring-border [&_svg]:size-7">
          {icon}
        </div>
      )}
      <h2 className={cn('font-display font-bold text-fg', size === 'lg' ? 'text-2xl' : 'text-lg')}>
        {title}
      </h2>
      {description && <p className="max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-2 flex flex-wrap items-center justify-center gap-3">{action}</div>}
    </div>
  );
}
