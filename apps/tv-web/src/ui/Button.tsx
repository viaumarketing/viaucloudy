import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Focusable } from '../focus/Focusable';

export interface ButtonProps {
  label: string;
  icon?: LucideIcon;
  onPress?: () => void;
  variant?: 'secondary' | 'primary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  /** Icon-only button: `label` is its accessible name. */
  iconOnly?: boolean;
  focusKey?: string;
  disabled?: boolean;
  pressed?: boolean;
  /** Small trailing text (e.g. "S1:E3", a count). */
  badge?: ReactNode;
  className?: string;
  testId?: string;
  onFocused?: () => void;
}

/** The 10-foot button: dark glass at rest; focused = the white "lift" + ring + zoom. */
export function Button({
  label,
  icon: Icon,
  onPress,
  variant = 'secondary',
  size = 'md',
  iconOnly = false,
  focusKey,
  disabled,
  pressed,
  badge,
  className,
  testId,
  onFocused,
}: ButtonProps) {
  const classes = [
    'btn',
    'ring',
    variant !== 'secondary' && `btn-${variant}`,
    size !== 'md' && `btn-${size}`,
    iconOnly && 'btn-icon',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <Focusable
      focusKey={focusKey}
      className={classes}
      onEnter={onPress}
      disabled={disabled}
      label={iconOnly ? label : undefined}
      pressed={pressed}
      testId={testId}
      onFocused={onFocused ? () => onFocused() : undefined}
    >
      {Icon ? <Icon aria-hidden="true" strokeWidth={2.25} /> : null}
      {iconOnly ? null : <span>{label}</span>}
      {badge ? <span className="btn-badge">{badge}</span> : null}
    </Focusable>
  );
}
