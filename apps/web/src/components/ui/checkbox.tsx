'use client';

import { Check, Minus } from 'lucide-react';
import { Checkbox as RadixCheckbox } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface CheckboxProps {
  checked?: boolean | 'indeterminate';
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Visible label (clickable). Omit only when an external label is wired with `id`/`aria-label`. */
  label?: ReactNode;
  description?: ReactNode;
  name?: string;
  value?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  className?: string;
  'aria-label'?: string;
}

export function Checkbox({
  checked,
  defaultChecked,
  onCheckedChange,
  label,
  description,
  id: givenId,
  invalid,
  className,
  ...props
}: CheckboxProps) {
  const autoId = useId();
  const id = givenId ?? `checkbox-${autoId}`;
  const descriptionId = description ? `${id}-description` : undefined;
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <RadixCheckbox.Root
        id={id}
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={(state) => onCheckedChange?.(state === true)}
        aria-describedby={descriptionId}
        aria-invalid={invalid || undefined}
        className={cn(
          'focus-ring mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150',
          'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary',
          'disabled:cursor-not-allowed disabled:opacity-50',
          invalid ? 'border-danger' : 'border-border-strong hover:border-white/40',
        )}
        {...props}
      >
        <RadixCheckbox.Indicator className="text-white">
          {checked === 'indeterminate' ? (
            <Minus className="size-3.5" strokeWidth={3} aria-hidden="true" />
          ) : (
            <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
          )}
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      {(label || description) && (
        <div className="grid gap-0.5">
          {label && (
            <label htmlFor={id} className="cursor-pointer text-sm leading-6 text-fg">
              {label}
            </label>
          )}
          {description && (
            <p id={descriptionId} className="text-xs text-muted">
              {description}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
